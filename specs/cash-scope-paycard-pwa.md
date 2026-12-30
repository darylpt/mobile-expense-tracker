# Cash Account Scope, Overview Pay Action & PWA Offline Pass

**Status:** ✅ Implemented (`v0.38.0`, 2026-12-31); `v0.38.1` patch fixes Vercel build/output so production deployments include `out/sw.js`
**Version:** `0.38.1` (patch deployment wiring on feature `0.38.0`; IDB `v22`; Supabase migration `022` unchanged)
**Base:** `f031631` (`v0.37.1` + migration 022) → worktree branch `feat/cash-scope-paycard-pwa`
**Plan:** [`cash-scope-paycard-pwa-pass.md`](./cash-scope-paycard-pwa-pass.md)
**Decisions:** DD-123 (Overview inline liability Pay action), DD-124 (per-account cash denomination scope; retires DD-121 single-cash guard while keeping all other DD-121 clauses), DD-125 (PWA install hint + offline app-shell service worker; push notifications declined). Preserves DD-001–DD-122, especially tokens-only/masking/44px/ARIA, locked Overview order/density (DD-004/DD-110/DD-111) except the narrow DD-123 inline Pay action, and explicit-save/scope fences.

---

## 1. Purpose

Deliver three accepted decisions on top of the already-live `cash_denominations.account_id` migration `022`:

- **A. Client adoption of per-account cash denominations** so multiple (and archived) Cash accounts reconcile independently without cross-account corruption.
- **B. Overview liability-row Pay action** as a narrow inline exception to the deferred Overview density scope.
- **C. PWA Add-to-Home-Screen hint + versioned offline app-shell service worker** for local-first reliability; no backend/push changes.

## 2. Data Model & Persistence

### CashDenomination (`src/types/index.d.ts`)
| Field | Type | Notes |
|---|---|---|
| id | string | UUID primary key |
| accountId | string \| null | Scoped cash account id; null only for unresolved legacy rows. New writes require non-null `accountId: string` (`CashDenominationInput`). |
| date | ISO date | YYYY-MM-DD |
| denomination | number | bill/coin value |
| count | number | count |

- **IndexedDB v22** (`DB_VERSION = 22`): `cashDenominations` keeps the `date` index and adds compound `by-account-date` on `['accountId', 'date']`.
- **v21→v22 upgrade** is non-destructive and enqueues no sync entries:
  - Creates `by-account-date` if missing.
  - Backfills missing `accountId` deterministically: if an account id `'cash'` exists → `'cash'`; else if exactly one local cash-type account exists (including archived) → its id; else `null`.
  - Existing non-null `accountId` values, other fields, and queued work remain untouched.
- **IDB CRUD:** `getCashDenominationsForAccountDate(accountId, date)`, `addCashDenomination` requiring non-null `accountId`, account-scoped `deleteCashDenominationsByDate(date, accountId)`; `getAllCashDenominations` retained for backup/resync. Legacy `accountId: null` rows are not indexed under any account and are never deleted by scoped clears.
- **Backup/import:** JSON v2 round-trips `accountId`; `normalizeBackup`/`importAllData` preserve explicit string/null scopes, normalize invalid present values to null, and apply the deterministic single-cash fallback only to rows missing the field when safe. CSV/dataset replacement keeps its existing contract (clears `cashDenominations`, snapshot `[]`; no new CSV column).
- **ensureUuids():** remaps legacy non-UUID `accountId` values in `cashDenominations`, sync-queue payloads, and dataset marker snapshots.
- **Sync:** `accountId` maps to `account_id`; null/undefined `account_id` is omitted from cash-denomination outbound payloads so remote scopes are never cleared; cash-denomination payloads are excluded from balance-snapshot shape defaults (`value`/`use_sub_split`/`sub_splits`); `pullStore` adopts remote `account_id` onto unresolved local rows when no local queue entry is pending, preserving local non-null and queued rows.
- **Supabase migration 022:** unchanged. Operator-reported applied to live Supabase on 2026-12-31 (user verification: column/index/FK/functions OK, anon revoked, 0 legacy rows in table). Local tests do not independently verify live state.
- **Malformed legacy account guard:** `resolveCashDenominationFallbackAccountId` and `isCashAccount` tolerate missing/non-string account `name`/`id` rows during v21→v22 upgrade and backup import; missing-field backup rows get deterministic fallback while explicit `null` stays null.

### Overview Pay action prefill
Shared helper `src/lib/pay-prefill.ts` provides `getTransferCategoryName(categories)` and `buildLiabilityPayPrefill(account, transferCategory)` → `{ type: 'transaction', toAccount: account.id, category: transferCategory, description: 'Pay <name>' }`. Used by Overview `AccountsSnapshot` through `MonthlySummaryCard`, `/accounts` hub, and `/accounts/detail`.

### PWA shell files
- `scripts/generate-sw.mjs` runs as the explicit final command of `npm run build` (`next build && node scripts/generate-sw.mjs`, not an npm lifecycle hook) and emits `out/sw.js` with a versioned cache name (`expense-tracker-shell-<version>-<contentHash>`) and precache manifest of all exported route HTML files (`out/**/*.html` mapped to routes incl. `/`, `/transactions/`, `/plan/`, `/accounts/`, `/accounts/detail/`, `/settings/`, `/available-balance/`, `/stocks/`, `/payout/`, `/login/`, `/404.html`), `/manifest.json`, `/icons/*`, `/favicon.ico`, and `/_next/static/*` assets. `vercel.json` selects plain static mode (`framework: null`), pins `buildCommand: npm run build`, and sets `outputDirectory: out` so Vercel serves the static export including `out/sw.js` instead of using the Next.js adapter.
- SW behavior: install fetches every precache URL with bounded concurrency + retries, verifies all entries are present in the cache, and only then calls `skipWaiting()`; any still-failing URL deletes the partial cache and rejects install (browser retry) so an incomplete shell never activates; activate removes old `expense-tracker-shell-` caches + `clients.claim()`; fetch ignores non-GET/cross-origin entirely, never caches API/JSON user data, keeps `_rsc`/`.txt` RSC requests network-only without HTML fallback, navigation is network-first with cached route/shell fallback, and same-origin precached static assets are cache-first with network fallback/update. No auto-reload of open pages.
- `ServiceWorkerRegistration` registers `/sw.js?v=<APP_VERSION>` only when `NODE_ENV === 'production'` in supported browsers; dev/Jest never register; errors are swallowed with no UI.
- `InstallHint` (mounted via `LayoutWithError`) is a non-flow fixed/floating dismissible toast (bottom-right desktop `md+`, above mobile `BottomNav`/safe-area, `z-[25]` below BottomNav/modals/QuickAdd, pointer events on the card only; showing/dismissing causes no main/hero displacement) and device-local (`expense_tracker_install_hint_dismissed_v1`). Shown only when not standalone, not dismissed, verified scope has transactions, and a captured `beforeinstallprompt` (`Install` + `Dismiss`) or iOS/Safari-like fallback (browser-menu guidance + `Dismiss` only) applies. Never requests push permission.
- Push notifications are explicitly declined (not implemented/parked).

## 3. Feature Behavior

### Track A — Cash reconciliation UI
- `CashDenominationInput` requires `accountId`, scopes load/save/delete to account+date, includes `accountId` in `scopeKey` (resets saved/count state on account/date/scope change), saves with `accountId`, and preserves plain-total fallback/coherence behavior.
- `/available-balance` and `ReconcileDrawer` remove the single-active-cash guard: each cash account row (including archived cash per archived reconciliation rules) has its own scoped picker/mode; plain-total saving clears only that account+date's breakdown; legacy `accountId: null` rows are ignored in per-account UI and preserved in storage/backup.
- `scripts/check-supabase-schema.mjs` checks `cash_denominations.account_id` with migration `022_cash_denomination_account_scope.sql`.

### Track B — Overview Pay action
- `AccountsSnapshot` accepts optional `onPayLiability?: (account: Account) => void`; renders the compact `Pay*` button only for existing, non-archived, liability accounts whose displayed `amountOwed > 0`. Hidden for asset/archived/overpaid/paid-off/orphan/rollup/TOTAL and when no handler exists.
- Button uses `getPayLiabilityLabel` visible text with a label-in-name-friendly accessible name `${visibleLabel} for <account name>` (e.g. `Pay Card for BPI Visa`, containing the visible label), token styling/focus ring, ≥44px below `lg`, compact `lg:min-h-9`; added inside the left header block beside the account link without changing row/section order.
- `MonthlySummaryCard` wires `useQuickAdd` + shared prefill; no write until Save; Cancel writes nothing; QuickAdd sanitization prevents self-transfer from sticky defaults.
- DD-123 recorded; locked Overview order/density E2E remains passing.

### Track C — PWA install hint & offline shell
- Install hint is a non-flow fixed/floating toast (bottom-right desktop `md+`, above mobile `BottomNav`/safe-area, `z-[25]` below BottomNav/modals/QuickAdd, pointer events on the card only) so showing/dismissing causes zero displacement of main/hero and never covers BottomNav; shows `Install` + `Dismiss` when a prompt is captured, or browser-menu guidance (`Use your browser menu → Add to Home Screen`) with `Dismiss` only on iOS/Safari-like fallback (no Install button without a prompt), persists dismissal device-locally, suppresses in standalone/empty-data/login, and has 44px below-`lg`/compact-desktop tokenized controls.
- Offline app-shell E2E (`e2e/offline-app-shell.spec.ts`, prod static config) parses emitted `PRECACHE_URLS` and verifies every URL is in the installed cache, seeds/asserts stale cache deletion on activate, verifies open pages are not auto-reloaded when a new worker takes control, offline reload and route navigation with IndexedDB data, no cached cross-origin/API/RSC data, no failed static assets, and install hint floating/no-displacement, accessibility/44px, install/dismiss persistence, standalone suppression across 1280/390/320 Light/Twilight.

## 4. Key Decisions & Governance

- DD-123/DD-124/DD-125 added to [`DESIGN_DECISIONS.md`](../DESIGN_DECISIONS.md) with conflict log; DD-121 updated to note single-cash guard retired by DD-124 while other clauses stay active.
- No schema/API/writer changes beyond the client adoption; migration 022 untouched.
- Explicit supersession only for DD-121 single-cash guard; no other active decision reversed.
- Docs updated: `specs/project-spec.md`, `specs/README.md`, `specs/available-balance.md`, `specs/retention-ux-pass.md`, `specs/e2e-testing-playwright.md`, `DESIGN.md`, `ARCHITECTURE_MAP.md`, `README.md`, `docs/design-audit.md`, `specs/state.yaml`.

## 5. File Map

| Area | Files |
|---|---|
| Types/constants | `src/types/index.d.ts`, `src/lib/constants.ts` |
| IDB/backup/UUID | `src/lib/idb.ts` |
| Sync | `src/lib/sync.ts` |
| Cash UI | `src/components/available-balance/CashDenominationInput.tsx`, `src/app/available-balance/page.tsx`, `src/components/accounts/ReconcileDrawer.tsx` |
| Pay action | `src/lib/pay-prefill.ts`, `src/components/summary/AccountsSnapshot.tsx`, `src/components/summary/MonthlySummaryCard.tsx`, `src/app/accounts/page.tsx`, `src/app/accounts/detail/page.tsx` |
| PWA/install | `src/lib/install-prompt.ts`, `src/components/layout/InstallHint.tsx`, `src/components/layout/ServiceWorkerRegistration.tsx`, `src/components/layout/LayoutWithError.tsx`, `src/app/layout.tsx`, `src/app/fonts/*` (self-hosted latin variable fonts + OFL licenses replacing build-time Google Fonts), `scripts/generate-sw.mjs`, `package.json`, `vercel.json`, `playwright.prod.config.ts` |
| Schema probe | `scripts/check-supabase-schema.mjs` |
| Unit tests | `src/lib/idb-upgrade-v22.test.ts`, `src/lib/idb-cash-scope.test.ts`, updates to `idb.test.ts`, `backup-roundtrip.test.ts`, `idb-import-uuid-snapshot.test.ts`, `sync.test.ts`, `outbox-safety.test.ts`, `CashDenominationInput.test.tsx`, `page.cash-coherence.test.tsx`, `page.liability.test.tsx`, `ReconcileDrawer.test.tsx`, `MonthlySummaryCard.test.tsx`, new `AccountsSnapshot.test.tsx`, `install-prompt.test.ts`, `InstallHint.test.tsx`, `ServiceWorkerRegistration.test.tsx`; existing upgrade tests' DB_VERSION assertions updated to 22 |
| E2E | new `e2e/cash-account-scope.spec.ts`, `e2e/overview-pay-card.spec.ts`, `e2e/offline-app-shell.spec.ts`; updated `e2e/fixtures.ts`, `e2e/retention-ux-pass.spec.ts` R8 |

## 6. Verification (observed 2026-12-31)

- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — **104 suites / 1308 tests passed**.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — success (13 routes); explicit build step `node scripts/generate-sw.mjs` emitted `out/sw.js` with versioned cache name + 55-URL precache manifest. Fonts switched to self-hosted latin variable WOFF2 (`src/app/fonts/`, OFL licenses; same families/weights) via `next/font/local`, removing the build-time Google Fonts fetch that intermittently failed Next 16.2.9 CI with extensionless font URLs (`vercel/next.js#99114`). `v0.38.1` patch: build script changed to `next build && node scripts/generate-sw.mjs` and `vercel.json` selects plain static mode (`framework: null`) with `buildCommand: npm run build` + `outputDirectory: out` after production verification found Vercel had skipped the npm `postbuild` hook, leaving `/sw.js` 404 (and a Next.js-preset `outputDirectory: out` preview failed its adapter expectation).
- Targeted dev Playwright (`chromium` + `mobile`, plan §7 existing + new specs) — **141 passed / 1 pre-existing viewport-conditional skip / 0 failures**.
- Prod static offline/A2HS spec (`playwright.prod.config.ts`) — **3 tests passed / 0 failures** on each of three repeated runs (`--repeat-each=3` → 9/9 passed; complete precache, stale cache cleanup, no auto-reload, offline reload/navigation, floating hint no-displacement; cache content compared order-independently and navigation-aborted requests excluded from static-failure assertions).
- Full prod static Playwright suite (`playwright.prod.config.ts`, `--workers=1 --retries=0`) — **27/27 passed**.
- `npm run check:version` — pass (`0.38.1` across 5 files).
- `npm run check:docs` — pass.
- `python3 supabase/tests/022_cash_denomination_migration_test.py` — pass (migration 022 unchanged; SQL verifier).
- Targeted dev Playwright affected specs (`cash-account-scope`, `overview-pay-card`, `retention-ux-pass`; chromium+mobile) — **28/28 passed** after follow-up fixes.
- Follow-up fixes (2026-12-31): SW install now requires every precached URL (bounded concurrency + retries; deletes partial cache and fails install before `skipWaiting` on failure) with E2E manifest-completeness/stale-cache/no-auto-reload checks; malformed legacy account rows guarded in v22 upgrade/backup import with regression tests; legacy-null E2E assertion targets real denomination regions; Pay labels use label-in-name-friendly `${visibleLabel} for <account name>` names; InstallHint is a non-flow fixed/floating toast with E2E hero/main box invariance before/after show and dismissal; docs/counts aligned. No Design Checker issues remain open.

## 7. Acceptance Rubric Status

| ID | Status | Evidence |
| --- | --- | --- |
| R1 | Pass | `idb-upgrade-v22.test.ts` fresh v0→v22 index, v21 backfill cash/single/archived/multi-null, queue untouched; docs DB v22 |
| R2 | Pass | `idb-cash-scope.test.ts`, UUID remap test, CashDenominationInput/page/ReconcileDrawer per-account tests, legacy null untouched/ignored |
| R3 | Pass | Sync payload/prepare/pull tests, backup roundtrip/fallback tests, CSV/dataset tests unchanged passing |
| R4 | Pass | Multi-cash unit/E2E, archived cash scope, `e2e/cash-account-scope.spec.ts` 320/390/Light/Twilight, masking |
| R5 | Pass | `AccountsSnapshot.test.tsx`, `MonthlySummaryCard.test.tsx`, `e2e/overview-pay-card.spec.ts` (desktop/mobile visibility, label-in-name accessible names, prefill/no write, save/cancel, 44px, overflow, locked order) |
| R6 | Pass | `install-prompt.test.ts`, `InstallHint.test.tsx`, prod offline spec install hint floating/no-displacement/dismiss/persistence/fallback/standalone; no push |
| R7 | Pass | `out/sw.js` complete-precache emission, every emitted precache URL present in cache, stale cache deleted on activate, no auto-reload on new controller, offline navigation/reload, prod-only registration helper tests, no cross-origin/API caching |
| R8 | Pass | DD-123/124/125 + DD-121 note/conflict log; migration 022 applied-state recorded accurately; docs/specs/index/state/map/README/DESIGN/available-balance updated; version 0.38.1 (deployment patch); check:docs/version pass |
| R9 | Pass | Full lint/tsc/Jest/build, targeted Playwright, prod offline spec, SQL verifier pass; no unintended schema/API/writer changes; existing tests updated only for explicitly changed behavior |
