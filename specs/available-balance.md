# Available Balance / Cash Reconciliation

**Status:** ✅ Implemented (updated `v0.38.0`: per-account cash denomination scope IDB v22, single-cash guard retired by DD-124, archived cash scoped; v0.37.0 plain-total default/opt-in full-width denominations/mobile reconcile sheet; v0.32.0 pristine state/current−expected/explicit Post Adjustment)

A reconciliation screen that shows expected vs. actual current balance for each account, with an explicit optional Post Adjustment that creates a reconciliation adjustment transaction.

---

## Route

`/available-balance`

## Purpose

Provide a daily reconciliation check: "Do my actual bank/cash balances match what the ledger says I should have?" Comparing balances is observation-only; posting an adjustment is always an explicit per-account **Post Adjustment → Confirm / Cancel** step that creates a reconciliation adjustment transaction (`entryKind: 'reconciliation_adjustment'`), excluded from monthly income/expenses/budgets and bot summary.

## How It Works

### Expected Balance

For each account, the expected balance is computed by `src/lib/reconciliation.ts`:

```
expected = account.startingBalance + sum(net flow of all transactions up to today)
```

Transaction flow rules:
- **Income:** `toAccount` gets `+amount`
- **Expense:** `fromAccount` gets `−amount`; if `toAccount` exists it gets `+amount`
- **Transfer:** `fromAccount` gets `−amount`, `toAccount` gets `+amount`

Every account is included (even zero-balance) so all accounts can be reconciled. Results are sorted by the account's `sortOrder` (same order as Settings). Archived accounts remain included and fully reconcilable, including reconciliation adjustments; archiving only hides an account from new-entry pickers and entry shortcuts.

### Current Balance

User enters the actual current balance per account manually. Stored in IndexedDB (`balanceSnapshots` store) and synced across devices via Supabase.

- **Pristine / unentered rows:** an account with no saved snapshot starts in a neutral unentered state. `CurrencyInput` receives `null` and renders empty with `Enter balance` (assets) or `Enter owed` (liabilities); the Difference cell shows a neutral muted `—`; `Post Adjustment` is hidden; no snapshot write occurs on pristine load.
- **Valid entry:** typing a valid finite number (including explicit `0`) marks the row entered and persists the snapshot as before. Draft strings allow intermediate values (`"-"`, `"0."`, `""`) without coercion to 0; explicit `0` is shown as `0` (never hidden by `value || ''`).
- **Clearing drafts:** once a valid entry has been persisted (loaded snapshot or session upsert to IDB/syncQueue), clearing the input shows an empty draft while retaining the saved value, difference, and Post Adjustment (never overwriting with 0 until a valid input is entered). Only a never-persisted draft (for example `"-"` or a value cleared before its upsert ran in the current scope) returns to neutral unentered without writing 0. The same rule applies in `ReconcileDrawer` and keeps `/accounts?tab=reconcile` consistent with IDB/sync.
- **Liability signs:** liability input accepts positive Amount Owed (and negative for overpaid credit) and persists the canonical signed snapshot value (`negative = owed`; `-0` normalized to `0`). Saved snapshots hydrate as positive owed display via `toDisplayOwedValue` / `toCanonicalSignedValue`.
- **Scope fencing:** `draftInputs` reset on `scopeKey` change; stale drafts/snapshots never cross identity or verification transitions.
- **Placeholder/input sizing (`v0.32.0` follow-up):** the current-balance input widens to `w-28 sm:w-32` so `Enter balance` / `Enter owed` and 6–7 figure values fit without clipping at 320/390; the mobile card Current row uses `flex-wrap` with right-aligned `ml-auto` controls so 320×640/390/768/1280 all have zero horizontal overflow while placeholders remain readable.
- **Sibling reconciliation parity (`v0.32.0` follow-up):** `/accounts?tab=reconcile` and `ReconcileDrawer` honor the same pristine contract — missing snapshots show `Current: —`, a neutral muted `—` difference/status, `Enter balance` / `Enter owed` placeholder, and no Post Adjustment until a valid entry; intermediate drafts and explicit `0` work as above, clearing unsaved rows returns neutral without writing 0, clearing saved rows keeps the saved value without writing 0, and liability rows render positive `Expected Owed` / `Current Owed` / `Credit` via `toDisplayLiabilityBalance` instead of raw negative expected/current values. Saved snapshots still hydrate and persist canonical signed values under the same scope fences; an async snapshot read that settles after cash-denomination hydration or an early user edit preserves that populated state instead of clobbering it.

### Difference

```
difference = current − expected
```

Positive (jade surplus) = have more than expected. Negative (crimson shortfall) = have less than expected. Balanced shows neutral ink. Unentered rows show neutral muted `—` instead of a crimson/jade signed amount.

### Cash Account Special Handling

The Cash account (`id = 'cash'`) defaults to **plain-total** entry (auto-saving the existing balance-snapshot behavior). An opt-in **denomination grid** mode lets users enter physical bill/coin counts (₱1000, ₱500, ₱200, ₱100, ₱50, ₱20, ₱10, ₱5, ₱1) instead of typing a total — see the v0.37.0 section below.

### Cash denomination UX (`v0.37.0` DD-121 as amended by `v0.38.0` DD-124)

- **Per-account scope (`v0.38.0`, DD-124):** `CashDenomination` records carry `accountId: string | null` (IDB v22, compound `by-account-date` index on `['accountId', 'date']`). New writes always store a non-null `accountId`; `CashDenominationInput` requires `accountId`, filters reads/writes/deletes by account+date, includes `accountId` in its scope key (resetting saved/count state on account/date/scope change), and saves `{ accountId, date, denomination, count }`. `getCashDenominationsForAccountDate(accountId, date)` scopes loads; `deleteCashDenominationsByDate(date, accountId)` clears only that account+date's rows. Legacy `accountId: null` rows are never attributed to an account, ignored in per-account pickers/save/delete, and preserved in storage/backup/resync.
- **Multiple & archived cash accounts:** The DD-121 single-cash guard is retired (DD-124). Every cash account (including archived cash, which remains reconcilable per archived rules) gets its own independent scoped denomination mode/picker and plain-total editing; one account's breakdown/save/plain clear never affects another account or legacy rows.
- **Default & entry:** Cash Wallet / Cash accounts open in plain-total mode. Denomination mode opens per account only when a scoped denomination snapshot already exists for that account+date (auto-detected via `getCashDenominationsForAccountDate`) or the user explicitly clicks `Use denominations`; `Enter total instead` returns to plain mode. Legacy null rows never auto-open any account.
- **Full-width picker:** The picker renders in a full-width expandable region below the desktop table row (extra `colSpan` row) or below the mobile account card, preserving compact rows and zero horizontal overflow at 320–1280.
- **Coherent save:** `Save Breakdown` is the single explicit save for denomination counts; it writes the scoped `cashDenominations` snapshot (replace that account+date) and then updates the reconciled `balanceSnapshots` total together (`onTotalChange` fires on load and explicit save, not on each count edit). Entering denomination mode from plain total carries the saved plain total into the picker until counts are entered (`Showing your saved total until you enter a breakdown.`), so toggling never shows `₱0.00` against a nonzero saved Difference/Post Adjustment. Save is disabled until a count is edited or an existing scoped snapshot was loaded. Plain-total editing clears only that account+date's breakdown.
- **Mobile reconcile sheet (DD-121):** At `<lg` on `/accounts?tab=reconcile`, selecting a row opens an accessible mobile sheet (`role="dialog"`, `useDialogBehavior` focus trap/Escape/restore, body scroll lock, heading focus/scroll) containing the same `ReconcileDrawer`; desktop keeps the side-by-side list + drawer. Selecting no row leaves the list unobstructed and does not auto-open a sheet. `ReconcileDrawer` uses the same per-account scoped reads/clears and allows archived cash accounts their own picker.

## Data Model

**Store:** `balanceSnapshots` — IndexedDB, synced via Supabase

```typescript
interface BalanceSnapshot {
  id: string;           // = accountId (one snapshot per account)
  accountId: string;
  value: number;
  updatedAt: number;
  useSubSplit?: boolean;
  subSplits?: { id: string; label: string; amount: number }[];
  userId?: string;
  createdAt: number;
}
```

**Store:** `cashDenominations` — IndexedDB v22, synced via `apply_managed_write` (migration 022)

```typescript
interface CashDenomination {
  id: string;
  accountId: string | null; // null only for unresolved legacy rows; new writes require string
  date: string;             // ISO date "YYYY-MM-DD"
  denomination: number;     // bill/coin value
  count: number;
}
```

Indexes: `date` and compound `by-account-date` (`['accountId', 'date']`). The v21→v22 upgrade creates the compound index and backfills missing scopes deterministically: `'cash'` when that account id exists, else the single local cash-type account (including archived), else null; rows with null `accountId` remain in storage/backup but are not indexed under any account. Sync omits null/undefined `account_id` outbound and pulls remote `account_id` onto unresolved unqueued local rows. Schema probe: `scripts/check-supabase-schema.mjs` checks `cash_denominations.account_id` labeled migration `022_cash_denomination_account_scope.sql`.

## Local identity scope

Available Balance reads and edits `balanceSnapshots` and cash-denomination
records only while the current local data scope is verified. Sign-out, account
change, verification revocation, and unmount hide the saved values; stale reads
and callbacks cannot publish into a later scope or start new writes. Existing
IndexedDB records are retained, not transferred or cleared.

This is client-side containment. A write already admitted while the scope was
verified may finish. Non-managed stores use the transactional revision protocol
with owner binding, content fingerprints, and receipts, but older clients can
still write non-managed tables directly via PostgREST and local deletes land
before server agreement; see [user-data-isolation.md §8](user-data-isolation.md#8-known-gaps).

## Migration History

- **v8→v9:** Added `balanceSnapshots` store + `createdAt`/`updatedAt` on Account & Category
- **v13:** Added `useSubSplit` and `subSplits` fields to `BalanceSnapshot`
- **v21→v22 (`v0.38.0`):** Added `CashDenomination.accountId: string | null` and compound `by-account-date` index; deterministic legacy backfill (no queue writes). Supabase migration `022_cash_denomination_account_scope.sql` adds nullable `cash_denominations.account_id` FK/index + backfill and RPC account_id persistence (operator-reported live applied 2026-12-31: column/index/FK/functions present, anon revoked, 0 legacy rows backfilled).

## UI

### Desktop (`lg:`)

Table layout: Account | Expected | Current (input) | Difference

### Mobile (`<768px`)

Card layout — each account is a separate card with the same fields stacked vertically.

## Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| **Explicit Post Adjustment only** | Comparing is observation-only; differences post only after explicit per-account `Post Adjustment` → `Confirm` / `Cancel`. The resulting `reconciliation_adjustment` transaction converges expected balance but stays excluded from monthly income, spending, budgets, and bot summary. |
| **Pristine unentered state** | Missing snapshots are not treated as 0; rows stay neutral (`—`, hidden Post Adjustment, zero writes) until the user enters/saves a value. |
| **Per-account snapshots** | One `BalanceSnapshot` per account, keyed by `accountId`. Simpler than per-date history. |
| **localStorage migration** | Initial version stored current balances in `localStorage`. Migrated to IDB (v8→v9) for cross-device sync. Legacy migration code preserved in page component. |
| **Cash denomination grid** | Physical cash has a natural denomination breakdown. Entering counts is more accurate than typing a number. |

## Files

| File | Role |
|------|------|
| `src/app/available-balance/page.tsx` | Route page, scope-fenced snapshot/draft state, pristine unentered presentation, sub-split UI, cash denomination toggle, explicit Post Adjustment |
| `src/lib/reconciliation.ts` | Pure function: `calculateExpectedBalances()` |
| `src/components/available-balance/CashDenominationInput.tsx` | Per-account scoped denomination grid (fallback saved total, explicit Save Breakdown wiring) + `CashDenominationInput.test.tsx` |
| `src/types/index.d.ts` | `BalanceSnapshot`, `CashDenomination` interfaces |
| `src/lib/idb.ts` | `getBalanceSnapshots()`, `upsertBalanceSnapshot()`, scoped `getCashDenominationsForAccountDate()` / `addCashDenomination()` / `deleteCashDenominationsByDate(date, accountId)`, v22 upgrade |
| `src/lib/reconciliation.test.ts` | Unit tests for expected balance computation |
| `src/app/available-balance/page.liability.test.tsx`, `page.scope.test.tsx`, `page.cash-coherence.test.tsx`, `page.provider-scope.test.tsx` | Pristine neutral/no Post Adjustment, explicit 0, draft clearing, saved hydration, liability signs, scope-switch draft reset, multi-cash independent/archived scope, plain/breakdown coherence |
| `src/app/accounts/page.test.tsx`, `src/components/accounts/__tests__/ReconcileDrawer.test.tsx` | Sibling reconciliation pristine/neutral rows, positive liability expected/current, saved hydration, draft/explicit-0/clear behavior, persisted-clear retention, async load-race preservation, zero pristine writes, per-account scoped picker/archived |
| `supabase/tests/022_cash_denomination_migration_test.py`, `supabase/tests/022_cash_denomination_account_scope_test.sql` | Migration 022 SQL verification (unchanged by v0.38.0) |
| `scripts/check-supabase-schema.mjs` | Live schema probe includes `cash_denominations.account_id` (migration 022) |


## v0.37.0 / v0.38.0 Verification

- `CashDenominationInput.test.tsx` — fallback plain total without writes, explicit Save Breakdown writes counts + updates total with scoped accountId, existing-snapshot load hydration, other-account/legacy rows ignored, saved/count reset on date/account/scope change.
- `page.liability.test.tsx` / `page.scope.test.tsx` / `page.cash-coherence.test.tsx` — plain default, opt-in/auto-open mode, multi-cash independent pickers/saves, archived cash scope, plain clear isolated per account, legacy null ignored, scope fences.
- `ReconcileDrawer.test.tsx` — plain default, opt-in/existing-snapshot auto mode, multi-cash allowed per account, archived cash picker, legacy null ignored, hydration.
- `idb-upgrade-v22.test.ts`, `idb-cash-scope.test.ts`, `backup-roundtrip.test.ts`, `idb-import-uuid-snapshot.test.ts`, `sync.test.ts` — v22 index/backfill, scoped CRUD/delete, legacy backup/fallback, UUID remap, sync null-omit/pull adoption.
- `e2e/cash-account-scope.spec.ts` (chromium+mobile), updated `e2e/retention-ux-pass.spec.ts` R8, `e2e/phase1-passbook-revamp.spec.ts`, `e2e/accessibility-revamp.spec.ts` — two-cash independent breakdowns/plain clear/reload/legacy null/archived/320/390/1280/Light/Twilight/masking.
- Migration 022 operator-reported applied live 2026-12-31 (column/index/FK/functions OK, anon revoked, 0 legacy rows); local tests do not independently verify live Supabase state.
