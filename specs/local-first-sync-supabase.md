# Spec: Local-First Sync with Supabase

**Status:** ✅ Done

---

## Objective

Replace the purely offline PWA with a **Local-First Sync** architecture where
IndexedDB remains the instant UI cache and Supabase serves as the remote cloud
broker for cross-device syncing.

---

## Constraints

- Zero server-side operations: no Next.js server components, API endpoints, or
  SSR mechanics.
- Offline-first: disconnecting the network must NOT crash the app. The ledger
  must remain fully interactive offline using the IDB fallback.
- Zero regression: all existing unit tests and pure aggregation functions must
  remain intact.
- Per-user data isolation: each user sees only their own data (via `user_id`).
  This was changed from the original shared-ledger design — see
  [`user-data-isolation.md`](./user-data-isolation.md).

---

## 1. PostgreSQL Schema

The six CSV-managed stores below map to Supabase tables. The full store inventory is in [the project data model](project-spec.md#3-data-model). UUID primary keys match the
`crypto.randomUUID()` format. Timestamps are `TIMESTAMPTZ` — conversion between
`Date.now()` ms and Postgres happens in the sync layer.

### Tables

#### accounts

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PK` | Matches front-end ID |
| `name` | `TEXT NOT NULL` | |
| `starting_balance` | `DOUBLE PRECISION NOT NULL DEFAULT 0` | |
| `sort_order` | `INTEGER` | Display order (lower = first); added in migration 003 |
| `archived` | `BOOLEAN NOT NULL DEFAULT false` | Added in migration 019; hides the account from new-entry pickers while history/reports/sync stay visible. Omitted RPC values preserve the stored flag; explicit `false` unarchives |
| `user_id` | `UUID NOT NULL → auth.users(id) ON DELETE CASCADE` | Added in migration 002 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ DEFAULT NULL` | Soft-delete column |

#### categories

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PK` | |
| `name` | `TEXT NOT NULL` | |
| `type` | `TEXT NOT NULL CHECK (type IN ('income','expense','transaction'))` | |
| `sort_order` | `INTEGER` | Display order; added in migration 003 |
| `user_id` | `UUID NOT NULL → auth.users(id) ON DELETE CASCADE` | Added in migration 002 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ DEFAULT NULL` | Soft-delete column |

#### transactions

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PK` | |
| `amount` | `DOUBLE PRECISION NOT NULL` | |
| `date` | `DATE NOT NULL` | |
| `type` | `TEXT NOT NULL CHECK (type IN ('income','expense','transaction'))` | |
| `category` | `TEXT NOT NULL` | |
| `from_account` | `UUID → accounts(id) ON DELETE SET NULL` | Nullable for pure income |
| `to_account` | `UUID → accounts(id) ON DELETE SET NULL` | Nullable for pure expense |
| `description` | `TEXT` | |
| `user_id` | `UUID NOT NULL → auth.users(id) ON DELETE CASCADE` | Added in migration 002 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ DEFAULT NULL` | Soft-delete column |

Indexes: `date`, `type`, `user_id`

#### cash_denominations

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PK` | |
| `date` | `DATE NOT NULL` | |
| `denomination` | `DOUBLE PRECISION NOT NULL` | Bill/coin value |
| `count` | `INTEGER NOT NULL` | |
| `user_id` | `UUID NOT NULL → auth.users(id) ON DELETE CASCADE` | Added in migration 002 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ DEFAULT NULL` | Soft-delete column |

#### payouts

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PK` | |
| `date` | `DATE NOT NULL` | |
| `total_amount` | `DOUBLE PRECISION NOT NULL` | |
| `split_mode` | `TEXT NOT NULL CHECK (split_mode IN ('amount','percentage'))` | |
| `splits` | `JSONB NOT NULL DEFAULT '[]'` | Nested `PayoutSplit[]` |
| `savings_sub_split` | `JSONB` | Nullable nested object |
| `user_id` | `UUID NOT NULL → auth.users(id) ON DELETE CASCADE` | Added in migration 002 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ DEFAULT NULL` | Soft-delete column |

#### budget_targets

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PK` | |
| `category` | `TEXT NOT NULL` | |
| `month` | `TEXT` | `"YYYY-MM"` or NULL for global default |
| `amount` | `DOUBLE PRECISION NOT NULL` | |
| `user_id` | `UUID NOT NULL → auth.users(id) ON DELETE CASCADE` | Added in migration 002 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |
| `deleted_at` | `TIMESTAMPTZ DEFAULT NULL` | Soft-delete column |

Indexes: `category`, `user_id`

### LWW Trigger (all tables with updated_at)

```sql
CREATE OR REPLACE FUNCTION prevent_older_update()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.updated_at <= OLD.updated_at THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- Applied to: accounts, categories, transactions, payouts, budget_targets
```

### RLS (per-user, after migration 007)

Every table is gated on `auth.uid() = user_id`, but migration 007 splits the
policy set:

- **Six managed tables** (`accounts`, `categories`, `transactions`,
  `cash_denominations`, `payouts`, `budget_targets`): `SELECT USING
  (auth.uid() = user_id)` only. `INSERT`/`UPDATE`/`DELETE` policies are
  dropped; writes must go through `apply_managed_write` or
  `replace_user_dataset`, which run as `SECURITY DEFINER` and enforce the
  dataset generation.
- **Remaining synced tables** (`stocks`, `stock_transactions`, `dividends`,
  `balance_snapshots`): SELECT/INSERT/UPDATE/DELETE, all gated on
  `auth.uid() = user_id`.
- **`dataset_generations`**: `SELECT USING (auth.uid() = user_id)` only; the
  RPCs own inserts and updates.

---

## 2. Sync Strategy — Outbox Pattern

### Local Sync Queue (IndexedDB store)

```
syncQueue {
  key: auto-incrementing ID
  value: {
    id: string;
    storeName: string;
    recordId: string;
    operation: 'create' | 'update' | 'delete';
    payload: object | null;
    timestamp: number;       // monotonic counter (syncSeqCounter)
    retryCount: number;
    datasetGeneration?: number; // managed writes carry the hydrated generation
    state?: 'pending' | 'paused' | 'blocked';
    lastError?: string | null;    // retained with the payload
    ownerId?: string | null;      // account that produced the mutation
  }
  indexes: { byTimestamp: number }
}
```

Failed work is never deleted for failing. After five failed attempts the entry
keeps its payload and error and moves to `state: 'paused'`; background cycles
skip it, and Settings → Cloud Sync → “Retry paused uploads” resets it to
`pending` with `retryCount: 0`.

`last_sync_time` advances only when the queue is empty **and** the dataset
replacement marker is `applied`. A pending, failed, or conflicting replacement
is reported instead of “Synced!”, so an empty queue never by itself claims the
cloud state is settled.

### Ownership and proof before acknowledgement

- Every queued entry records the account that produced it (`ownerId`, taken from
  the `lastUserId` marker at write time). An entry stamped for a different
  account is moved to `state: 'blocked'` and never replayed; an unstamped entry
  is claimed only when the verified marker already names the signed-in account.
- Managed stores already proved their write through `apply_managed_write` plus a
  read-back. Non-managed stores now do the same: compare-and-set against the
  recorded baseline on `updated_at`, then read the row back and compare it before
  the entry is acknowledged. A write the server did not persist stays queued.
- `STORES.SYNC_META` (DB v16) holds each record's last observed server revision
  (`baselineRevision`). Pulls record it; a mutation whose CAS matches nothing is
  moved to `blocked` with its payload, because retrying cannot fix it.
- “Retry paused uploads” re-arms `paused` entries only. Ownership, revision and
  manual blocks require their own explicit resolution path.
- `resyncAll()` no longer clears the queue. It enqueues only records that have no
  queued entry, so paused, blocked and delete operations survive a rebuild.

### Acknowledgement is a comparison, not an assumption

- A non-managed write is acknowledged only when the row the server returns carries
  every intended business value. A missing field fails the comparison, so a write
  the server skipped (`prevent_older_update()`) cannot be reported as applied.
  Server-owned metadata (`revision`, `user_id`, `dataset_generation`) is stripped
  from outgoing payloads and excluded from that comparison.
- A create uses `insert`, not `upsert`: an existing id returns `23505`, and the
  row is then compared instead of overwritten.
- An update or delete with **no recorded baseline** does not guess. The remote row
  is read; if it already matches the intent the entry is acknowledged as already
  satisfied, otherwise the entry becomes `blocked` with `blockReason: 'revision'`
  and keeps its payload. A missing remote row is a create/recovery decision, not
  an upsert.
- A pull writes baselines inside the same transaction that merges its rows, so a
  crash cannot leave rows updated with stale compare-and-set tokens.

### Revision protocol (migration 009)

For the four non-managed stores, the client prefers a transactional RPC:
`apply_revision_write(p_store, p_operation, p_record_id, p_expected_revision,
p_record, p_operation_id)`.

- The queue entry id is the operation id, so a retried request is recognisably
  the same request. The server stores a receipt with a SHA-256 fingerprint of the
  full request (store, operation, record id, expected revision and record
  content) in the same transaction as the mutation. A replay returns the original
  result only when the fingerprint matches exactly; reusing an id with changed
  payload or expected revision returns `manual_reconciliation` and is never
  replayed or applied. Receipts created before migration 013 have no fingerprint
  and are likewise `manual_reconciliation` instead of being replayed.
- Acceptance: an exact retry of a fingerprinted request returns `replayed` once;
  changed content, a changed expected revision, or a legacy NULL-fingerprint
  receipt returns `manual_reconciliation` with no ledger or receipt mutation;
  the client blocks it with `blockReason: 'manual'`, keeps the payload and never
  falls back to a direct write. Receipts remain isolated by `user_id`. Manual
  entries are cleared only by the explicit “Discard manual” action, never by an
  automatic cycle.
- The RPC receives the server table name, not the IndexedDB store key
  (`stockTransactions` → `stock_transactions`, `balanceSnapshots` →
  `balance_snapshots`).
- The expected revision comes from `syncMeta`. The client freezes that value on
  the queue entry before the first RPC and reuses it on every retry. Within one
  sync cycle, an applied revision is also carried in memory per
  `store:record`, so a later queued write to the same record uses the previous
  result instead of the stale baseline read at the start of the cycle. The new
  baseline is written in the same final IndexedDB transaction that removes the
  queue entry, so an interrupted cleanup retries with the original fingerprint
  instead of producing a false `manual_reconciliation`. A mismatch returns
  `conflict`, which the client records as `blocked` with
  `blockReason: 'revision'` and keeps the payload.
- A create that collides with an existing cloud row is acknowledged when the
  remote row already matches the intended business values. If it differs, it
  stays a revision block; the explicit Resolve action converts it to an update
  pinned to the fetched remote revision, so it cannot loop on expected revision
  0. A create whose id belongs to another account, or whose remote row is a
  tombstone, is manual/open and never written. Resolve never resurrects a
  tombstone; that requires a separate explicit decision, and the local payload
  is retained until the operator discards it.
- The capability is probed, not configured: the first call that answers
  `PGRST202` marks the protocol absent for the session and every later write uses
  the proven legacy path. No error other than "function does not exist" falls
  back.
- Managed stores keep `apply_managed_write` and its dataset-generation fence;
  adopting them is a later gate.

Activation order: this client (inert while the function is absent) → apply 008 →
apply 009 → apply 013. Applying 009 activates the protocol for new writes;
013 binds receipts to full request content and requires this client's
`manual_reconciliation` handling. Existing rows without a numeric revision keep
using the legacy path until a pull records one.

### Blocked work is resolved, not retried

- `blocked` carries `blockReason`: `ownership` (another account produced it),
  `revision` (the cloud moved, or no baseline exists), or `manual` (a legacy
  receipt without a fingerprint or changed content for an already-used operation
  id). Automatic cycles skip revision and manual conflicts; ownership-blocked
  entries become attemptable again only when the owning account holds the
  verified scope.
- Settings → Cloud Sync shows “Resolve N blocked” only for revision conflicts
  (`blockReason: 'revision'`); ownership and manual blocks are separate counts
  and are not included in that button. Resolve applies the local payload on top
  of the current remote row after an explicit confirmation. For a colliding
  create it converts the entry to an update pinned to the fetched revision; for
  other conflicts it rebases the entry. Entries whose remote row is gone stay
  blocked.
- Manual reconciliation entries keep their payload and are shown as a separate
  count; the revision resolver never clears them. Settings offers an explicit
  “Discard N manual” action with confirmation. It removes only local queue
  payloads owned by the currently authenticated user and never writes to the
  cloud, so manual blocks are not a dead end and are never dropped
  automatically.
- Summary, Resolve and Discard are scoped to the verified authenticated user
  ID, not the `lastUserId` marker. Signing out leaves the marker, so a different
  account on the same browser sees zero of the previous account's counts and
  cannot discard its payloads.
- `Retry paused uploads` re-arms only paused entries owned by the currently
  authenticated account.
- The header badge is derived from the current authenticated account's queue
  state (`paused` + `revision blocked` + `manual` + `ownership`), not from an
  increment/reset counter.

### Deletion archive

`STORES.SYNC_DELETIONS` (DB v15) keeps a recoverable copy of any local record a
pull removes because the cloud row was tombstoned or belongs to a superseded
dataset generation. Entries record `storeName`, `recordId`, the local payload,
`reason`, and the remote `deleted_at`.

### Atomic Enqueue

Each `add*` / `update*` / `delete*` in `idb.ts` enqueues a sync entry **inside
the same IndexedDB transaction** as the data write — atomic by construction.

**Monotonic counter:** Instead of `Date.now()`, the timestamp uses
`++syncSeqCounter` seeded with `Date.now()` on init. This guarantees strict
FIFO ordering during bulk imports where multiple entries share the same
millisecond timestamp.

### Dataset replacement gate

CSV import writes a durable `datasetMarkers` snapshot and clears managed queue entries in one transaction. `backgroundSync` reads `dataset_generations.generation`; a non-applied marker is applied through `replace_user_dataset` before any managed push or pull. The RPC records the snapshot UUID for idempotent retry and returns `conflict` when another device advanced the generation.

Managed single-record writes use `apply_managed_write(p_generation, p_store, p_operation, p_record_id, p_record)`. `apply_managed_write`, `replace_user_dataset` and `apply_revision_write` are `SECURITY DEFINER` and authenticate through `auth.uid()`; their default `EXECUTE` to `PUBLIC` is revoked, and only `authenticated` is granted it, so another login cannot set `request.jwt.claim.sub` and write a different ledger. Migration 019 (`019_account_archive_hide.sql`, reviewable local migration **not** applied to staging) adds `accounts.archived`; apply 019 before letting a v0.30 client sync against Supabase (an 018 server would ignore the payload and a v0.30 pull would normalize the missing column to `false`). `apply_managed_write` inserts `COALESCE(archived, false)` and preserves the stored value when `archived` is omitted from an update, while `replace_user_dataset` joins the existing user-owned account row to preserve omitted values and honors explicit `false` to unarchive. Signatures, `SECURITY DEFINER`, `search_path`, ACLs, and the `expense_integration`/bot contract are unchanged. Direct INSERT/UPDATE/DELETE policies on the six managed tables are removed, so a legacy client that omits the generation cannot write at all. The trigger also requires `NEW.dataset_generation` to equal the current generation. `dataset_generations` is read-only to clients. Creates and updates carry the record's `updated_at`; the RPC writes that incoming timestamp (server time only when it is absent), so the LWW trigger still skips a queued change older than the stored row instead of overwriting newer data.

When the remote generation advances, a client with no queued managed writes reconciles the authoritative remote snapshot with paginated reads and replaces the six local stores in one transaction that also rechecks the applied marker identity (user ID, generation, snapshot ID) and `syncQueue`. A client with no local marker starts at generation 0, so any remote generation above 0 triggers that reconcile instead of preserving stale local-only rows. If a concurrent import or replacement changed the marker while the remote pages were fetched, the stores, queue, and marker are left untouched and the current marker is returned so the next step handles its pending or conflict state. A client with queued managed edits receives a `conflict` marker containing a local snapshot; its queue and local rows are preserved until the user resolves it. Adoption of a pending `local` marker under the authenticated user ID checks, copies, and deletes the marker in one `datasetMarkers` readwrite transaction, so a concurrent import cannot overwrite the user marker or delete a newer local marker.

When `apply_managed_write` returns `conflict` during a push, `processSyncQueue` stops immediately without incrementing the retry count or dropping the entry, then reports the conflict to `backgroundSync`. `backgroundSync` rechecks the marker inside the snapshot transaction and records a conflict marker with the current local rows; the rest of the queue is left untouched, and no pull runs against the superseding remote snapshot.

Conflict resolution rebuilds the snapshot from the current local six stores, clears only the managed queue entries represented by that snapshot, writes the pending marker, and activates the next generation before calling the RPC. The marker is re-read inside that transaction and the next generation derives from that fresh view (`max(generation, remoteGeneration) + 1`), so a concurrent import or reconciliation is never overwritten with stale data; if the marker is no longer a conflict, nothing is rebuilt or applied. Each replacement RPC outcome commits only if the marker still matches the user ID, snapshot ID, generation, and status the attempt started from; a newer import wins untouched and no active generation is rolled back. Edits queued during the RPC carry the new generation and are pushed after the replacement succeeds. On failure the marker, snapshot, and queued edits remain intact.

### Process Sync Queue (3-phase)

The queue is processed in three distinct phases to avoid IndexedDB
async-boundary leaks:

1. **Read** — single read-only transaction to fetch all pending entries
2. **Network** — non-managed entries upsert directly. Managed entries call `apply_managed_write` with the applied generation; a `conflict` response stops the phase and keeps the entry and the rest of the queue untouched. An entry stamped below the current generation is not dropped: replacement transactions clear managed entries atomically, so a surviving older-generation entry is a post-snapshot edit from a tab with a stale in-memory generation. It raises a managed conflict before any write or pull so the queue and local rows are preserved for explicit resolution
3. **Write** — fresh readwrite transaction to delete successes and update retry counts; a retry is only re-put if the entry still exists. A managed conflict rethrows after this phase so `backgroundSync` can record the conflict marker instead of pulling

### Conflict Resolution: Last-Writer-Wins

Non-managed pushes use direct upserts; managed pushes use the generation-fenced RPC and verify the persisted row before acknowledging a queued create or update. A rejected managed edit remains queued and enters actionable conflict state, including when the generation is unchanged. Explicit resolution replaces the entire cloud managed dataset with the current local snapshot at a newer generation.

Pulls compare per-record timestamps, preserve queued local edits, and validate the applied marker inside the managed-store write transaction. See the correction details below for replacement-time replay and stale-cycle fencing.

### Soft-delete strategy

- "Delete" operations set `deleted_at` + `updated_at` on Supabase (never
  hard-delete from the REST API).
- During pull, records with `deleted_at` set are purged from local IDB.

### ensureUuids()

Called at the start of `backgroundSync()`. Scans every account and category for
legacy slug IDs (non-UUID strings) and replaces them with
`crypto.randomUUID()`. The old primary key is deleted before the new one is
written, so the unique account-name index never holds both rows. One
`readwrite` transaction covers accounts, categories, transactions,
balanceSnapshots, syncQueue, and datasetMarkers: transaction refs, a balance
snapshot's `id`/`accountId`, queue identity fields, and every persisted
replacement-marker snapshot follow the new IDs. The completion flag is
versioned. `uuid_migration_v2_done` is set only after the transaction commits.
The earlier `uuid_migration_done` key is ignored, so an installation that
completed the first migration still runs this corrected one once; after that
commit the versioned flag suppresses the scan on later syncs.

### resyncAll() recovery

Clears the entire sync queue and re-enqueues all local data in dependency order:

1. Accounts
2. Categories
3. Cash denominations
4. Payouts
5. Budget targets
6. Transactions

This ensures FK dependencies are satisfied when pushing to Supabase (accounts
must exist before transactions referencing them). Button in Settings with
confirmation dialog.

### Auto-sync after CRUD

Every `enqueueSyncEntry()` call triggers `requestSync()` — a debounced function
(2 second debounce) that imports `backgroundSync()` dynamically (to avoid
circular dependency) and calls it. Sync fires automatically after every local
change without manual intervention.

---

## Hosted schema prerequisites

The client cannot verify the hosted schema for itself, and an incomplete
deployment fails quietly: managed writes queue, retry, and pause, while the UI
keeps working from IndexedDB.

Run `npm run check:schema` (needs `NEXT_PUBLIC_SUPABASE_URL` and the anon key) to
probe what the deployed client can actually reach. It reports, per object, the
migration that supplies it.

Probed 2026-11-17 against the project in `.env.local`:

```text
ok       table accounts (accounts)
MISSING  table dataset generations (dataset_generations)  — apply 007_dataset_generation.sql
MISSING  rpc   managed write (apply_managed_write)        — apply 007_dataset_generation.sql
absent   rpc   replace dataset (replace_dataset)          — apply 007_dataset_generation.sql
```

As a result, managed stores (accounts, categories, transactions, cash
denominations, payouts, budget targets) have not been able to reach this project
since the dataset-generation routing landed, while non-managed stores (stocks,
stock transactions, dividends, balance snapshots) still use plain REST.

Ordering, when the gap is closed:

1. Apply `007_dataset_generation.sql` only. Do **not** re-run
   `002_user_isolation.sql` — it truncates every table.
2. Apply `008_record_revisions.sql` after that. It is safe on its own once the
   deployed client strips server metadata (0.19.11 or later).
3. Apply `009_revision_write_rpc.sql` after that; it activates the transactional
   revision protocol for stocks, stock transactions, dividends and balance
   snapshots. Managed stores are unaffected.
4. Apply `011_revoke_public_managed_writes.sql` after 007, even if 009 is
   deferred. It is forward-only: it removes `PUBLIC` execution of the installed
   managed-write RPCs and keeps the `authenticated` grants.
5. Apply `012_bind_revision_write_owner.sql` after 009. It is forward-only:
   it binds revision-protocol creates to `auth.uid()` and repairs replay receipt
   identity, and it fails closed if 008/009 are absent.
6. Apply `013_revision_receipt_fingerprint.sql` after 012. It adds the
   fingerprint column and enforces full request matching; legacy receipts are
   flagged for manual reconciliation.
7. Re-run `npm run check:schema` and confirm every line reads `ok`.
8. Run the authenticated acceptance journeys before trusting sync again.

---

## 3. Network Lifecycle

### Startup Flow

```
mount → AuthGuard checks session
         ↓
    [authenticated] → localStorage lastUserId check → maybe clearAllLocalData()
         ↓
    refreshTransactions() ← from local IDB (instant)
         ↓
    [if online] backgroundSync() ← fire-and-forget
         ↓
    ensureUuids() → migrate legacy slug IDs
         ↓
    processSyncQueue() → push local changes to Supabase
         ↓
    pullStore(each store) → pull fresh data for all 10 synchronized stores
         ↓
    refreshTransactions() → re-read from IDB, UI updates
```

**Critical:** The UI never waits for the network. `refreshTransactions()` runs
immediately from IDB; sync is a background promise.

### Online and foreground reactivity

The authenticated provider starts a sync when connectivity returns. It also
requests a sync when the document becomes visible while online, so a resumed
PWA checks for changes made on another device. The app does not poll in the
background.

Every `sync-complete` event carries the syncing `userId`. `TransactionProvider`
re-reads transactions, accounts, and categories from IndexedDB only when the
event matches its authenticated user. Other data consumers can refresh from
the same event. The startup path also reads IndexedDB after its sync attempt,
including when offline.

### Pull Strategy (per-record LWW merge)

```typescript
async function pullStore(storeName, userId):
  remoteRecords = await supabase.from(table).select('*').eq('user_id', userId)
  for each local record:
    if remote.deleted_at → purge locally
    else if remote.updated_at > local.updatedAt → take remote
    else → keep local
  for remaining remote-only records → add locally
```

---

## 4. File Plan

| File | Action |
|---|---|
| `supabase/migrations/001_schema.sql` | **NEW** — Full schema + LWW trigger + initial RLS |
| `supabase/migrations/002_user_isolation.sql` | **NEW** — TRUNCATE + user_id + per-user RLS |
| `supabase/migrations/003_add_sort_order.sql` | **NEW** — sort_order for accounts/categories |
| `src/lib/supabase.ts` | **NEW** — Supabase client wrapper (null if env missing) |
| `src/lib/sync.ts` | **NEW** — processSyncQueue, pullStore, backgroundSync, FIELD_MAP; user-scoped completion events, stale-cache ownership check, and auth-failure-safe guard cleanup |
| `src/lib/idb.ts` | **MODIFY** — Add syncQueue store, wrap CRUD to enqueue, monotonic counter, ensureUuids, resyncAll |
| `src/lib/constants.ts` | **MODIFY** — DB_VERSION, STORES including syncQueue |
| `src/context/AuthContext.tsx` | **MODIFY** — Auth provider + guard with useEffect redirect |
| `src/context/TransactionContext.tsx` | **MODIFY** — Auth-aware cache lifecycle, online and visible-resume sync, user-scoped completion refresh |
| `src/app/layout.tsx` | **MODIFY** — Wrap with AuthProvider + AuthGuard |
| `src/app/login/page.tsx` | **NEW** — Magic link form |
| `src/app/settings/page.tsx` | **MODIFY** — Sign-out button, SyncSection |
| `.env.local` | **NEW** — Supabase URL + anon key |

---

## 5. Edge Cases

| Case | Behavior |
|---|---|
| **Offline launch** | IDB loads instantly. Sync queue accumulates. No crash. |
| **Online→offline mid-sync** | Current queue entry fails (warn, retry later). No partial data. |
| **Same record edited on 2 devices offline** | See [Conflict Resolution](#conflict-resolution-last-writer-wins); rejected managed edits remain available for explicit resolution. |
| **Sync queue overflow** | Non-managed failures pause after 5 attempts with the payload and error retained; a background cycle never retries paused entries. Managed network failures remain queued for retry; managed write conflicts remain queued for explicit resolution. |
| **FK violation (23503)** | Dependency ordering ensures accounts → categories → … → transactions. resyncAll re-enqueues in correct order. |
| **First-time setup** | App works fully offline. Sync silently no-ops until Supabase configured. |
| **Sign-out with pending sync** | backgroundSync() runs first; if it fails and queue non-empty, user is warned before proceeding. |
| **Supabase not configured** | supabase client is null → sync no-ops, auth is disabled. App works fully offline. |
| **Overlapping sync cycles** | `syncInFlight` module-level guard prevents concurrent backgroundSync cycles. |
| **Auth lookup rejects** | `backgroundSync()` releases its in-flight guard so a later trigger can retry. |
| **Authenticated PWA resumes online** | A visible-document transition requests sync; matching user completion refreshes the IDB-backed transaction state. |
| **User changes during a pull** | A pull skips writes when `lastUserId` no longer matches its captured user. |
| **sort_order missing on remote** | Migration 003 must be run on Supabase, otherwise upsert returns 400 (unknown column). |

---

## 6. Migrations

### Migration order (run sequentially on Supabase)

1. `001_schema.sql` — tables, LWW trigger, initial auth.role() RLS
2. `002_user_isolation.sql` — TRUNCATE, user_id column, per-user RLS
3. `003_add_sort_order.sql` — sort_order on accounts + categories
4. `004_stock_sync.sql` — stocks, stock transactions, legacy dividends
5. `005_balance_snapshots.sql` — balance snapshots
6. `006_dividend_schema_compatibility.sql` — expanded dividend columns and backfill
7. `007_dataset_generation.sql` — generation table, read-only generation RLS, managed-write RPC, row fence, replacement RPC, revoked direct managed writes
8. `008_record_revisions.sql` — per-row revisions and LWW baseline
9. `009_revision_write_rpc.sql` — transactional revision write RPC
10. `010_expense_integration.sql` — private expense integration schema and dispatcher
11. `011_revoke_public_managed_writes.sql` — forward-only revocation of PUBLIC execution on apply_managed_write, replace_user_dataset and apply_revision_write
12. `012_bind_revision_write_owner.sql` — forward-only owner binding for apply_revision_write creates and replay receipt identity; fails closed if 008/009 are absent
13. `013_revision_receipt_fingerprint.sql` — content fingerprint for revision receipts; exact replay only, legacy/changed requests become manual reconciliation
14–18. `014`–`018` — read-only summary/ledger actions, typed account metadata, payout plans/installments, and Phase 3 ledger semantics (see [project-spec](project-spec.md#4-supabase-schema))
19. `019_account_archive_hide.sql` — `accounts.archived` plus 018-cloned `apply_managed_write`/`replace_user_dataset` preserving omitted archive flags; reviewable local migration, **not** applied to frozen staging; no bot contract change

After running migrations, `NOTIFY pgrst, 'reload schema'` or refresh the
Supabase API schema cache in Dashboard → API.

**Production status:** migration 007 is already applied in production following the user-confirmed successful pre-migration backup. Production postflight confirmed the generation table, six generation columns, both RPCs, and zero direct managed-write policies. Do not rerun migration 007 in production. Apply `011_revoke_public_managed_writes.sql` forward to remove the `PUBLIC` execution default that the original 007/009 left on the managed-write RPCs; it retains the `authenticated` grants. If 009 is already applied, also apply `012_bind_revision_write_owner.sql` forward: it binds revision-protocol creates to `auth.uid()` and repairs replay receipt identity, and it fails closed if 008/009 are absent. Then apply `013_revision_receipt_fingerprint.sql`: new receipts bind to full request content, exact retries replay, and legacy or changed requests are flagged for manual reconciliation. Do not rerun 009. Run 011/012 as the documented `postgres`/migration owner: `CREATE OR REPLACE` preserves `proowner`, so a non-owner non-superuser fails loudly, while a superuser replacing a pre-existing attacker-owned function leaves that owner in place. Verify function ownership in preflight when pre-existing objects are possible.

**Fresh deployments:** apply the migration sequence above, including 007, before enabling client sync. Without 007, `backgroundSync` stops before push/pull and leaves local data and the queue intact.

## 7. Key Decisions

| Decision | Rationale |
|---|---|
| All managed writes go through RPCs | Direct PostgREST writes cannot prove the client sent the current generation, so legacy upserts could overwrite current rows |
| Exact generation match in the trigger | Rejects omitted/older generations and arbitrary future generations |
| Generation table is client read-only | Only the RPCs may change server generation |
| Paginated remote reconciliation | Supabase caps a select at 1000 rows; a partial replace would drop rows |
| Pending managed edits produce a conflict | Silently dropping the queue or stale local rows loses user work |
| A fenced push keeps its queue entry | Retry counting would drop the user's write after five attempts even though only an explicit resolution can fix the generation |
| Local marker adoption is one transaction | Separate check, copy, and delete can overwrite a user marker or delete a newer local marker |
| Conflict preparation re-reads the marker | Reading before the transaction can rebuild and overwrite a marker changed by a concurrent import |

### Import sync correction (0.18.3)

The sync test harness models remote rows as records with unknown field values, so readback and queued-edit assertions remain type-checked without changing mock behavior.

Managed pulls validate the applied generation inside the IndexedDB write transaction; stale cycles stop before processing newer queue entries. Replacement completion rebases queued edits above cloud snapshot timestamps in FIFO order, including explicit conflict resolution. Managed writes require a persisted-row readback before acknowledgement; rejected writes remain queued and enter the existing actionable conflict state, including same-generation LWW conflicts across accounts, categories, transactions, payouts, and budget targets. Explicit resolution rebuilds the local snapshot and replaces the cloud dataset at a newer generation. Network failures retain the queue for retry. Pulls preserve records with queued changes. Settings status and repair behavior is documented in [CSV import](csv-import.md#marker-lifecycle-and-status).
