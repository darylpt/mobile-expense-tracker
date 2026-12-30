# Sync & Conflict Hardening (`v0.33.0`)

**Status:** ✅ Implemented locally (`v0.33.0`, IDB **v20** unchanged, local/reviewable migration `020`; **not applied** to frozen staging or operator-managed personal Supabase).

## Purpose

Close the remaining reliability and trust gaps in non-managed sync writes and conflict handling:

- stop silent direct PostgREST DML fallback for the six revision-protocol stores;
- lock down direct writes on the server with migration `020` (deploy client first, then apply migration);
- make missing-revision legacy rows upgrade safely through read-only backfill or an explicit `upgrade` block instead of silent LWW overwrite;
- archive every local delete atomically before removal so blocked/conflicted deletes can be restored;
- present honest, plain-language Cloud Sync states, itemized decisions, local-vs-cloud comparison, archive recovery and accurate dialogs across all viewports and themes;
- gate `last_sync_time` honestly and make restored rows refresh mounted views without reload.

## Data model & server contract

- **IDB stays v20** (16 stores). Additive optional fields only:
  - `SyncQueueEntry.blockReason?: 'ownership' | 'revision' | 'manual' | 'upgrade'`.
  - `SyncDeletionSnapshot` adds optional `ownerId`, `queueEntryId`, `cascadeGroupId` (backup v2 round-trips unchanged).
- **Local delete archive:** every `delete*` API (`deleteTransaction`, `deleteAccount`, `deleteCategory`, `deleteCashDenomination`, `deleteCashDenominationsByDate`, `deletePayout`, `deletePayoutPlan`, `deleteInstallmentBill`, `deleteStock` cascade, `deleteStockTransaction`, `deleteDividend`) writes `syncDeletions` entry `id = local-delete:<queueEntryId>`, `reason: 'local-delete'`, pre-delete payload and owner metadata in the same IndexedDB transaction as the removal and queue enqueue. Cascade/bulk operations share one `cascadeGroupId`. Acknowledged deletes remove the linked snapshot in the same final cleanup transaction.
- **Recovery helpers (`src/lib/idb.ts`):** `getLocalDeleteSnapshotByQueueId`, `getRecoverableSyncDeletions` (remote-tombstone / stale-dataset-generation only, owner-scoped, newest first), `dismissSyncDeletionSnapshot`, `restoreDeletedSnapshotAsNewCopy`, `resyncAll()` (iterates all 14 stores in `REENQUEUE_ORDER`, preserving existing queue entries).
- **Restore semantics:** never resurrect a remote tombstone under its deleted UUID. `restoreBlockedDelete` prefers the active cloud copy online, falls back to the local pre-delete snapshot offline/unavailable, and creates a new UUID copy (enqueued create) when the remote row is already tombstoned. `restoreDeletedSnapshotAsNewCopy` creates a fresh UUID identity for all stores including `balanceSnapshots` (which keeps its `accountId` relation; parent account required, no existing snapshot), and requires the parent stock for `stockTransactions`/`dividends`. `restoreBlockedDelete` enforces the same parent/no-duplicate guards in cloud, local and new-copy branches; `upsertBalanceSnapshot` locates an existing snapshot by `accountId` or `id` and preserves the restored UUID.
- **Migration `020_lockdown_non_managed_writes.sql`** (forward-only, idempotent, local/reviewable):
  - fail-closed prerequisites: receipts `request_fingerprint`, `revision` on all six non-managed tables, `bump_record_revision()`, `prevent_older_update()`, `apply_revision_write` with `payout_plans`/`installment_bills` whitelist (017), and `accounts.archived` (019);
  - drops direct insert/update/delete policies on `stocks`, `stock_transactions`, `dividends`, `balance_snapshots`, `payout_plans`, `installment_bills`; keeps RLS and select policies;
  - revokes all privileges from `PUBLIC`/`anon` on those six tables and `sync_operation_receipts`, revokes DML/TRUNCATE/REFERENCES/TRIGGER from `authenticated`, grants `SELECT` only to `authenticated`;
  - re-asserts `apply_revision_write` EXECUTE for `authenticated` only and `NOTIFY pgrst, 'reload schema'`.
  - **Rollout:** deploy `v0.33.0` client first (all six stores already write through `apply_revision_write`), then apply `020`. Older clients receive Postgres `42501` (HTTP 403), retry 5× and pause safely without dropping payloads.
- **Client write state machine (`src/lib/sync.ts`):**
  - no silent direct REST insert/update/delete for revision-protocol stores;
  - `UpgradeRequiredSyncError` / `blockReason: 'upgrade'` for `PGRST202`, `42501`/HTTP 403, unsupported-store RPC error, or a remote row lacking numeric `revision`;
  - missing local numeric revision does a read-only `SELECT` only: delete satisfied when remote missing/deleted; update satisfied + baseline backfill when remote already matches intent; matching baseline revision backfills `syncMeta.revision` and calls the RPC; missing/deleted remote on update -> `manual`; changed/no baseline -> `revision` (or `manual` when `requiresRevisionRpc`);
  - frozen `expectedRevision` before RPC, same-record FIFO (`blockedRecords`), atomic cleanup of queue entry, `syncMeta`, and linked `local-delete` snapshot;
  - `preparePayloadForRemote` fills non-managed NOT NULL defaults (stocks `sort_order`, stock transaction `fees`, balance snapshot `value`/`use_sub_split`/`sub_splits`/timestamps, dividend defaults);
  - `pullStore` returns boolean and stamps `ownerId` on pull deletion snapshots; `backgroundSync()` is the single writer of `last_sync_time` and advances it only when all 14 pulls return true, the queue is empty, and `datasetMarkers[user.id]` is `applied` at the active generation.
- **Summary/issues/helpers:** `getSyncFailureSummary` counts own paused/blocked/manual/upgrade while `ownership` counts ownership-blocked or foreign non-blocked entries (never leaking foreign payloads); new `getSyncStatusOverview`, `getSyncIssueItems`, `fetchCloudComparisonRow`, `retrySyncEntry`, `retryUpgradeBlockedEntries`, `keepLocalRevisionEntry`, `useCloudCopyForEntry`, `restoreBlockedDelete`, `confirmBlockedDelete`, `discardManualEntry`. Existing bulk helpers are backed by the per-item helpers and emit `sync-status-changed` / `sync-complete`.

## UI, accessibility & copy

- **`src/lib/sync-presentation.ts`:** deterministic unified state priority (`local-only` → `ownership-locked` → `upgrade-required` → `dataset-conflict` → `needs-manual` → `needs-review` → `paused` → `offline` → `syncing` → `pending` → `synced`), plain-language state/reason copy (dataset conflict/failed never echoes raw generation numbers or `lastError`; stock labels dedupe identical ticker/name), singular/plural grammar, masked local-vs-cloud comparison fields with zero internal columns.
- **`src/components/settings/CloudSyncSection.tsx`:** local-only read-only card (`authState === 'disabled'`), ownership lock read-only notice, loading skeleton, one polite `role="status"` live region, inline `role="alert"` errors, `Sync now`/`Try again` (hidden when `paused === 0`), itemized `Needs your decision` cards (cap 5 + `Show all N items`), Local-vs-Cloud comparison with `Check cloud copy`, per-item two-way actions, bulk actions, collapsed `Advanced → Re-sync all`, collapsed `Recently removed by sync (N)` disclosure with Restore as new copy and confirmed Dismiss, collapsed Technical details, masked `hideAmounts`, scope marker re-checks before dialog execution and focus restoration to the Cloud Sync heading when the last item resolves.
- **Destructive confirmations:** Cancel-first `ConfirmDialog` for `Overwrite Cloud Copy?`, `Discard Local Change?` (with JSON backup tip; single-item and bulk manual discard both remove the local queue entry and keep the cloud copy), `Delete From Cloud?`, `Dismiss Archived Item?`, accurate `Re-sync All Data`, and truthful Header `Sign out with unsaved changes?` copy (changes stay saved on device and sync when signing back in). Dialogs stay open with `aria-busy`/disabled controls until the async resolution settles; Cancel-first and scope re-checks preserved. `useCloudCopyForEntry` archives deleted local rows before removing them. `ConfirmDialog` accepts optional `extraContent` while keeping `aria-describedby` on the concise summary.
- **Header:** issue count is a `<Link href="/settings?section=preferences#cloud-sync">` with grammatically correct descriptive `aria-label` (`N sync issue(s) needs/need attention — open Cloud Sync`), compact icon/count pill below `lg` with full label at `lg+`; offline subtle pill with distinct struck-through cloud icon; version badge hidden below `lg`; `<h1>` keeps a 72px title floor with the Header `Sync now` icon hidden below `sm`; one `sr-only` polite live region for manual sync results; all decorative SVGs `aria-hidden`; token-based disabled styling; issue/offline pill minimum 44px target; >=8px control gaps below `lg`.
- **GlobalErrorBanner:** full-width `w-full max-w-6xl px-4 pt-3 sm:px-6` wrapper, `type="button"`, `h-11 w-11 lg:h-9 lg:w-9`, focus ring, hidden icons, and high-severity danger-token global sync alerts (message + link grouped without squeezing at 320px) for dataset replacement conflict (`/settings?section=data#cloud-replacement`) and app-update-required state; dismiss keys are user-scoped (scope context errors still take precedence).
- **Settings anchors:** `#cloud-sync` `scroll-mt-24` on Cloud Sync (hash opens Preferences & Sync on desktop/mobile) and `id="cloud-replacement"` `scroll-mt-24` on ImportSection conflict/failed banners. Deep links re-arm on section transitions, wait for async marker cards via mutation observation, scroll with sticky-header clearance in every engine, and still scroll when the scope is locked.
- **Hook reactivity:** scope-fenced `sync-complete` listeners in `useStocks`, `useCategories`, and `/available-balance` (matching `useAccounts`) refresh restored/deleted rows without manual reload.

## File map

- New: `supabase/migrations/020_lockdown_non_managed_writes.sql`, `src/lib/sync-presentation.ts`, `src/components/settings/CloudSyncSection.tsx`, `src/components/settings/CloudSyncSection.test.tsx`, `src/lib/sync-hardening.test.ts`, `src/components/layout/__tests__/GlobalErrorBanner.test.tsx`, `e2e/sync-ux-hardening.spec.ts`, this spec.
- Updated code/tests: `src/lib/idb.ts`, `src/lib/sync.ts`, `src/lib/idb.test.ts`, `src/lib/outbox-safety.test.ts`, `src/lib/sync.test.ts`, `src/hooks/useStocks.ts`, `src/hooks/useCategories.ts`, `src/app/available-balance/page.tsx`, `src/app/available-balance/page.scope.test.tsx`, `src/hooks/useStocks.scope.test.tsx`, `src/hooks/useCategories.scope.test.tsx`, `src/components/common/ConfirmDialog.tsx`, `src/components/common/Button.tsx`, `src/components/layout/Header.tsx`, `src/components/layout/__tests__/Header.test.tsx`, `src/components/layout/GlobalErrorBanner.tsx`, `src/app/settings/page.tsx`, `src/app/settings/page.test.tsx`, `scripts/check-supabase-schema.mjs`, `supabase/tests/expense-pilot.py`, `supabase/tests/010_migration_roles_test.py`, `e2e/fixtures.ts`, `e2e/settings-manual-blocked.spec.ts`, `e2e/settings-delete-blocked.spec.ts`, `e2e/settings-orphan-review-deeplink.spec.ts`, `playwright.manual-blocked.config.ts`.
- Deterministic Design Checker fixtures: `seedSyncScenario(page, scenario)` and `installSyncNetworkMock(context, fixture, requests)` in `e2e/fixtures.ts` support `local-only` (blank-env `out/` static export) and the authenticated scenarios `synced`, `offline-pending`, `paused`, `revision-conflict-edit`, `blocked-local-delete`, `manual-conflict`, `remote-tombstone-archive`, `dataset-conflict`, `ownership-locked`, `upgrade-required` with synthetic auth, deterministic table reads/RPC outcomes and non-loopback request aborts.
- Docs: `README.md` migration range 001–020, `specs/project-spec.md`, `specs/local-first-sync-supabase.md`, `specs/user-data-isolation.md`, `specs/README.md`, `ARCHITECTURE_MAP.md`, `DESIGN.md`, `specs/state.yaml`.

## Key decisions

| Decision | Rationale |
|---|---|
| Fail-closed migration `020` with linear prerequisite guard | Matches `007` managed-table lockdown and `019` ordering guard; no RPC signature or bot contract change |
| No silent direct DML fallback; upgrade block for missing RPC/403/missing numeric revision | Removes LWW bypass and infinite legacy loops; surfaces a plain "App update required" state while keeping payloads safe |
| Missing-revision read-only state machine | Safely acknowledges already-satisfied rows, backfills untouched legacy revisions, and otherwise blocks for review/manual/upgrade |
| Local delete archive in existing `syncDeletions` store | Zero IDB migration risk; backup v2 compatible; atomic same-tx archive enables recovery |
| Tombstones never resurrected; new UUID copies | Preserves server tombstone monotonicity across devices; balance snapshots use fresh UUID ids while retaining the parent `accountId` relation and one-per-account guard |
| Single `last_sync_time` writer with all-pull + empty-queue + applied-marker gate | Aligns runtime with `user-data-isolation.md` §8 contract; prevents "Synced" after partial pull errors |
| `resyncAll()` iterates all 14 stores in `REENQUEUE_ORDER` and keeps existing queue | Fixes earlier store omissions and matches accurate dialog copy |
| Deterministic synthetic Playwright fixtures | Zero live Supabase dependency; repeatable Design Checker matrix across states/viewports/themes/motion |

## Acceptance criteria (implemented)

- [x] Local-only blank-env Settings renders a read-only Cloud Sync card with no mutation controls.
- [x] Header sign-out confirmation states pending changes remain saved on this device and won't appear on other devices yet.
- [x] Re-sync All copy is accurate; `resyncAll` queues all 14 stores preserving paused/blocked/deletes.
- [x] Dataset replacement conflict links to `/settings?section=data#cloud-replacement` with `scroll-mt-24`.
- [x] Header issue pill is a Link to Cloud Sync with descriptive aria-label and one sr-only polite live region; decorative SVGs hidden; token disabled styles.
- [x] Unified Cloud Sync status priority, online/offline updates, loading skeleton, `Try again` hidden at 0 paused, honest `last_sync_time`.
- [x] Local delete archive is atomic for all 11 delete APIs including cascade/bulk groups; blocked deletes show `Deleted on this device`, `Restore item` and confirmed `Delete from cloud`; mounted stock/category/balance views refresh on `sync-complete`.
- [x] Recently removed by sync is collapsed by default with Restore as new copy (new UUID; parent guards) and confirmed Dismiss.
- [x] Needs your decision cards cap at 5 with Show all, show local-vs-cloud comparison without internal fields, mask `hideAmounts` as `****`, offer two-way/bulk actions, Cancel-first confirmations, technical details collapsed, scope re-check, focus restore.
- [x] Migration 020 lockdown with SQL tests; client no direct DML fallback; PGRST202/42501/403/missing revision -> upgrade block with plain UI.
- [x] GlobalErrorBanner width/touch/focus/aria/type fixes and high-severity sync alerts.
- [x] 1280×900, 768×1024, 390×844, 320×640 × Light/Twilight/System/reduced-motion checks cover zero overflow, >=44px below-lg targets with >=8px gaps, AA contrast, masking, dialog focus, zero console/page errors and zero non-loopback leaks.

## Verification notes

- SQL: `npm run test:expense-integration`, `npm run test:expense-migration-roles`, `npm run test:staging-db` (disposable local PostgreSQL; never hosted staging/personal). Migration `020` remains local/reviewable and unapplied to hosting.
- Jest: full `npm test -- --runInBand`.
- Playwright: manual-blocked config covers `settings-manual-blocked` + `sync-ux-hardening` deterministic scenarios; blank-env static export covers local-only; targeted blank-env settings/delete/deep-link/accessibility specs cover existing journeys.
- Live authenticated two-client verification and applying `020` to hosted databases remain operator follow-ups, not proven by local tests.
