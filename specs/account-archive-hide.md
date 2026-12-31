# Spec: Hide Archived Accounts from Pickers

**Status:** ✅ Done locally (`v0.30.0`, IDB `v20`, local reviewable migration `019` — **not applied to staging**)
**Requested / completed:** 2026-12-27

---

## Purpose

Let users retire an account they no longer use (e.g. `GoTyme(Sona)`) from new-entry selection without deleting its history, balances, reports, sync, or backup data.

An archived account stays visible everywhere historical data is read — Settings, Accounts hub/detail, Ledger and its account filter, passbooks, summaries, net worth, Available Balance/Reconcile (including reconciliation adjustments), Payout/Bills displays, backup/import, CSV import, exports, and OrphanReview relinking. Only new-entry pickers and transaction-entry shortcuts are gated.

## Data Model

### Local record

- `src/types/index.d.ts` adds optional `Account.archived?: boolean` (optional raw/legacy metadata, matching `accountClass?` / `accountType?` so legacy fixtures and unnormalized records remain valid).
- `NormalizedAccountMetadata.archived` is a **required `boolean`**. `normalizeAccountMetadata(account)` always returns `archived: account.archived === true`; missing, `null`, strings, and other truthy values normalize to `false`, and only strict `true` survives.
- `validateAccountMetadata` does not reject or validate `archived`; coercion belongs to the normalizer.
- Every persisted account write materializes a boolean through normalization: `addAccount` defaults `false`; `updateAccount` preserves the stored flag when omitted and coerces malformed input; IDB upgrade, backup import, CSV parser output, CSV retained accounts, and sync pulls all materialize `boolean`.
- Pure helpers in `src/lib/account-types.ts`:
  - `isArchivedAccount(account)` — strict `account.archived === true`.
  - `getAccountPickerAccounts(accounts, preserveIds = [])` — active accounts plus archived accounts whose IDs are explicitly in `preserveIds`; preserves input order, ignores unknown IDs, never mutates.
  - `getAccountPickerLabel(account)` — `${name} (Archived)` only when archived, otherwise `${name}`.
  - `resolveActiveAccountId(accounts, id)` — returns the ID only when it resolves to a non-archived account; unknown and archived IDs both return `''`.

### Persistence and migration

- **IDB v20** (`DB_VERSION = 20`): v19→v20 upgrade scans `accounts`, preserves `archived === true`, sets missing/malformed values to `false`, and does not change `updatedAt` or enqueue/edit sync entries. `getAllAccounts` remains unfiltered.
- **Backup**: `importAllData` normalizes account records; archived `true` round-trips, legacy backups missing the field import as boolean `false`, and re-export writes boolean `false`. Backup format version remains `2`.
- **CSV / dataset replacement**: parser-created accounts start `archived: false`; retained matched accounts inherit the normalized archived flag, so re-importing a CSV keeps an existing archived account archived while new CSV accounts start active. The durable replacement marker snapshot carries the boolean.
- **Sync**: `FIELD_MAP` documents `archived: 'archived'`; outbound `apply_managed_write` and `replace_user_dataset` payloads include the materialized boolean; `remoteToLocalRecord` normalizes pulled accounts so remote `true` stays `true` and a missing/malformed remote value becomes `false`. Revision-protocol stores, auth, and queue behavior are unchanged.
- **Cross-consumer freshness**: `useAccounts` publishes successful local account mutations to every mounted consumer through the `expense-tracker-accounts-changed` event (carrying the freshly read account list, source-token fenced), and each mounted instance refreshes on `sync-complete`. The root-layout `QuickAddSheet` and Plan/Bills pickers therefore reflect Settings archiving/unarchiving in the same SPA session without reload, and remote archive changes update already-mounted screens.

### Supabase migration `019_account_archive_hide.sql`

Reviewable, idempotent, forward-only local migration cloned from the **018** function bodies (not 016). **Not applied to synthetic staging or any hosted/personal database.** Deployment ordering: apply `019` before exercising a v0.30 client's sync against Supabase; an 018 server ignores the `archived` payload key and a v0.30 pull normalizes the missing remote column to `false`, which would clear archive flags. The migration:

1. Fails closed with `migration 019 requires migration 018` when the `apply_managed_write` / `replace_user_dataset` signatures, `dataset_generations`, 016 account columns (`account_class`, `account_type`), or 018 columns (`transactions.entry_kind`, `fee_amount`, `fee_category`, `category_id`, `fee_category_id`, `budget_targets.category_id`) are absent.
2. Adds `public.accounts.archived BOOLEAN NOT NULL DEFAULT false`.
3. Replaces `apply_managed_write`: account INSERT includes `archived` with `COALESCE(x.archived, false)`; conflict update uses `archived = CASE WHEN r ? 'archived' THEN EXCLUDED.archived ELSE accounts.archived END` so omitted updates preserve the stored flag.
4. Replaces `replace_user_dataset`: the account recordset includes `archived BOOLEAN`; a `LEFT JOIN` to the existing user-owned account row computes `CASE WHEN x.archived IS NULL THEN COALESCE(existing_account.archived, false) ELSE x.archived END`. New rows with an omitted field become `false`; existing archived rows stay archived when a legacy replacement omits it; explicit `false` unarchives.
5. Keeps signatures, `SECURITY DEFINER`, `search_path = public, pg_temp`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO authenticated`, and `NOTIFY pgrst, 'reload schema'` identical to 018. No `expense_integration` functions or other tables change, and the bot/Expense Integration contract is unchanged.

`supabase/tests/019_account_archive_hide_test.sql` covers column shape/default, function signatures/SECURITY DEFINER/grants/no PUBLIC execute, managed create/update omitted and explicit values (including archive and unarchive), replacement new/existing/omitted/explicit cases, and runs in the disposable local harness through `supabase/tests/expense-pilot.py`.

## Picker, Edit, Shortcut, and Settings Rules

| Surface | New-entry behavior | Existing-reference behavior |
|---|---|---|
| `QuickAddSheet` | Chips come from `getAccountPickerAccounts(accounts)` — active only. | Once accounts are loaded (`!isLoading`), both account slots are mapped through `resolveActiveAccountId` on open, prefill, account-list changes while open, and immediately before submit. Only affected slot(s) clear to `''`; no automatic fallback account. Archived prefill/sticky clears show `One or more selected accounts are archived or unavailable. Choose an active account.` Valid prefill is preserved while loading, and guards make zero `addTransaction` calls when blocked. |
| `EditTransactionModal` / `TransactionFormFields` | Create mode receives active aliases only. | Edit mode receives the active accounts plus the explicit union of archived `fromAccount`/`toAccount` IDs referenced by that transaction, labeled `(Archived)` via `getAccountPickerLabel`. Other archived accounts stay hidden; switching the reference to an active account is allowed. |
| `PayoutPlanEditorModal` | New rows and new target choices use active accounts only. | Per-row/current references (transfer target, allocation account, linked installment account, savings account) stay selectable when archived and are labeled `(Archived)`; other archived accounts are excluded. Existing plan edits preserve the current selection. |
| `InstallmentBillModal` | New bills list active liability accounts only; fallback lists active accounts only. | An existing bill's archived account is always preserved, labeled `(Archived)`, even when no active liability exists, and counts as the available liability selection so the fallback warning does not appear incorrectly. |
| Accounts hub/detail shortcut cards | Archived cards/detail remain visible; Pay / `+ Add` / `Add Entry` CTAs are disabled with `Archived — no new entries.` and handler guards. Account-scoped Quick Add still clears/blocks archived locked/counterparty accounts (`v0.39.0`). | Statement / Reconcile links, passbook history, passbook **Edit** (v0.39.0), and reconciliation remain available. |
| `PayoutColumnCard` | Archived transfer target disables `Prefill Transfer`, shows explanatory copy, and has a handler guard. | Transfer target name and archived card/history remain visible; plans without a target keep the existing prefilled Quick Add behavior. |
| Settings → Accounts | Add form has unchecked `Hide from pickers`; payload always emits boolean `archived`. | Edit form reflects the normalized flag; table and mobile card show an `Archived` badge next to the name using surface/ink tokens; unarchiving removes it. Accounts stay listed with no Settings filter or row quick toggle; duplicate-name, reorder, delete guard, and `ConfirmDialog` behavior are unchanged (an archived account with no transactions still deletes). |
| Historical surfaces | — | `useAccounts`, Ledger account filter, OrphanReview relink, Accounts hub/detail, passbooks, summaries, net worth, Available Balance/Reconcile (including adjustments), Payout/Bills displays, backup/CSV/exports, and Settings list remain unfiltered. |

## Key Decisions

- **Persisted, synced account flag** instead of UI-only localStorage hiding, so retirement follows the user across devices and survives restore.
- **Optional raw type + required normalized boolean**: keeps legacy/raw records and fixtures compatible while every persisted write and pull owns a real boolean (`archived === true` only).
- **Per-reference preservation, never a global archived list**: archived accounts appear only where the current record already points at them; new-entry rows and pickers remain active-only.
- **No deletion/tombstone semantics**: `deleted_at` and `syncDeletions` are untouched; archived is a visibility flag, not data removal.
- **Server-side replacement preservation**: `replace_user_dataset` keeps existing `archived` when a legacy client omits it, avoiding silent unarchiving during replacement, while v0.30 clients can explicitly send `false` to unarchive.
- **No bot contract change**: Expense Integration `/summary` and `/transactions` contracts and dispatcher functions are untouched.

## File Map

| File | Role |
|---|---|
| `src/types/index.d.ts` | Optional raw `Account.archived` |
| `src/lib/account-types.ts` | Normalized boolean, validation compatibility, `isArchivedAccount`, picker helpers, active-ID resolver |
| `src/lib/constants.ts` | `DB_VERSION = 20` |
| `src/lib/idb.ts` | v19→v20 backfill, normalized CRUD/import writes |
| `src/lib/csv-import.ts` | New parser accounts start `archived: false` |
| `src/lib/sync.ts` | `FIELD_MAP` entry and normalized pulls |
| `src/hooks/useAccounts.ts` | Local account-change event fan-out to sibling mounted consumers + `sync-complete` refresh |
| `supabase/migrations/019_account_archive_hide.sql` | Reviewable column + 018-based RPC replacements |
| `supabase/tests/019_account_archive_hide_test.sql` | Scoped disposable PostgreSQL behavioral test |
| `supabase/tests/expense-pilot.py` | Adds 019 SQL test file to disposable loop |
| `src/components/forms/QuickAddSheet.tsx` | Active-only chips + loading-safe sanitization/error/submit guard |
| `src/components/forms/TransactionFormFields.tsx` | Picker filtering + `(Archived)` labels with preserved IDs |
| `src/components/forms/EditTransactionModal.tsx` | Explicit per-transaction preserved archived IDs |
| `src/components/plan/PayoutPlanEditorModal.tsx` | Active-only new options + per-reference archived preservation |
| `src/components/plan/InstallmentBillModal.tsx` | Active-only new/fallback + existing archived bill account preservation |
| `src/components/plan/PayoutColumnCard.tsx` | Disabled archived-target prefill + explanatory copy + guard |
| `src/app/accounts/page.tsx` | Archived card visibility, disabled Pay/Add CTAs, note, guards |
| `src/app/accounts/detail/page.tsx` | Archived badge/note, disabled Pay/Add Entry, kept Reconcile/history |
| `src/app/settings/page.tsx` | `Hide from pickers` checkbox/helper, payload boolean, Archived badges |
| `e2e/fixtures.ts` | Optional `SeedAccount.archived`, materialized boolean |
| `e2e/account-archive-hide.spec.ts` | Two deterministic journeys (archive lifecycle + shortcut/edit preservation) |
| `playwright.prod.config.ts` | Includes archive spec in static-export suite |
| Unit tests | `account-types`, `idb`, `idb-upgrade-v16..v20`, `backup-roundtrip`, `idb-import`, `csv-import`, `dataset-replacement`, `sync`, `QuickAddSheet`, `EditTransactionModal`, `PayoutPlanBoard`, `InstallmentBillsPanel`, `settings/page`, plus existing lockstep fixtures |

## Acceptance Criteria (implemented)

1. `Account` raw field is optional while normalized metadata and persisted records expose boolean `archived`; missing/malformed normalizes to `false`, strict `true` survives, validation does not reject it.
2. IDB opens at v20; v19→v20 backfills missing/malformed `false`, preserves `true`, and changes neither `updatedAt` nor sync queue entries.
3. Add defaults `false`; update toggles/preserves/coerces; reorder and `getAllAccounts` do not drop or filter archived accounts.
4. Backup round-trips archived `true`/`false`; legacy missing imports as `false` and re-exports boolean `false`.
5. CSV replacement preserves matched archived `true`, starts unmatched/new accounts `false`, and retains booleans in the marker snapshot and re-import.
6. Outbound managed write/replacement payloads include `archived`; pull maps `true` and defaults missing/malformed to `false`.
7. Migration 019 fails closed without 018 markers, adds NOT NULL default `false`, preserves omitted values on update/replacement, honors explicit `false`, and preserves 018 signatures/ACL/PostgREST notify; disposable SQL test passes.
8. Archived accounts do not appear in QuickAdd chips, create-mode transaction fields, new payout rows/targets, or new installment bill choices (or active-only fallback).
9. Existing transaction/payout/installment references to archived accounts remain visible/selected, labeled `(Archived)`, other archived accounts stay hidden, and switching to active is allowed.
10. QuickAdd clears archived prefill/sticky only after accounts load, clears only the affected slot, shows the inline archived-account error, selects no automatic fallback, and never calls `addTransaction`.
11. Archived account cards/detail disable Pay/Add/Add Entry; archived payout targets disable and guard Prefill Transfer with explanatory copy.
12. Historical visibility remains unfiltered across Ledger/account filter, Accounts hub/detail, passbooks, summaries, net worth, Available Balance/Reconcile, Payout/Bills display, Settings, OrphanReview, backup, CSV, and exports.
13. Settings add defaults unchecked, edit reflects/updates the flag, payload emits boolean, table/card shows `Archived`, unarchive removes badge, and tokens are used (no raw palette classes).
14. Delete guard still blocks transaction-referenced accounts; archived account with no transactions reaches `ConfirmDialog` and can be deleted.
15. Docs/specs, version, tests, E2E, and disposable SQL test are updated; migration 019 remains documented as unapplied to staging; no bot/Expense Integration contract change.
16. Mounted `useAccounts` consumers (including the persistent root-layout `QuickAddSheet` and Plan/Bills pickers) refresh after same-session Settings archive/unarchive without a page reload and after `sync-complete`; sibling-update and sync-refresh unit tests plus the no-reload E2E journey cover it.

## Verification (2026-12-27)

- `npm run check:version` — `0.30.0` consistent across version files.
- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — 71 suites, 927 tests passed.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — static export succeeds (13 routes).
- Playwright/dev chromium+mobile — 127 passed / 1 existing skip; targeted affected specs + new spec passed in both projects, including the same-session Settings→persistent QuickAdd archive/unarchive journey without reload.
- `CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run test:e2e:prod -- --workers=1 --retries=0 --reporter=list` — 8/8 passed (6 existing filter tests + 2 new archive journeys).
- `npm run test:expense-integration` — passes in the disposable local PostgreSQL harness, including `supabase/tests/019_account_archive_hide_test.sql`; no staging/personal connection or migration application.
