# Cash Account Scope, Overview Pay Card & PWA Offline Pass

**Status:** Implemented at `v0.38.0` with `v0.38.1` deployment/build wiring patch (2026-12-31) — verification record in [`cash-scope-paycard-pwa.md`](./cash-scope-paycard-pwa.md)
**Target version:** `v0.38.0` (minor: client feature adoption + PWA capabilities; DB `v22`, migration `022` already authored/applied live)
**Base:** `f031631` (`feat/migration-022-cash-account-scope`, v0.37.1, includes migration 022 + tests) → worktree branch `feat/cash-scope-paycard-pwa`
**Decisions:** new DD-123 (Overview liability Pay action), DD-124 (per-account cash-denomination scope; retires DD-121 single-cash guard after rollout), DD-125 (PWA install hint + offline app shell; push declined). DD-004/110/111 preserved; DD-121 guard clause annotated superseded by DD-124, other clauses remain active.

---

## 1. Scope & constraints

Implement the three accepted architecture decisions:

- **A. Client adoption of `cash_denominations.account_id`** (migration `022` already live; old clients still work until adoption).
- **B. Overview liability-row Pay shortcut** (narrow DD-110/111 exception: inline action only; no section reorder/collapse).
- **C. PWA Add-to-Home-Screen hint + versioned offline app-shell service worker** (local-only; no backend/push). Push notifications remain declined.

Invariants: tokens-only colors/no raw palette, `hideAmounts` DD-002/008/114/115, `tabular-money`, no mid-figure wrap, ≥44px below `lg`/compact desktop, AA contrast, focus/ARIA, locked Overview DOM order/density (DD-004/110/111), explicit-save/no silent writes, scope/generation fences, no new schema migrations (022 already exists), no Supabase/writer/API changes, static export (`output: 'export'`, trailingSlash), blank-env build/offline local-only. No schema/DB version bump beyond IDB `v22`; Supabase migration stays `022`.

---

## 2. Track A — Client adoption of per-account cash denominations

### A1 — Types, constants, IDB v22 (`src/types/index.d.ts`, `src/lib/constants.ts`, `src/lib/idb.ts`)
- Add `accountId: string | null` to `CashDenomination` (nullable only for unresolved legacy rows; new writes always non-null).
- `DB_VERSION = 22`.
- Add compound index `by-account-date` on `['accountId', 'date']` (keep existing `date` index) in schema types and in upgrade:
  - Fresh DB (`oldVersion = 0`) creation includes index.
  - Existing DB upgrade `oldVersion < 22`: create index on existing `cashDenominations` store and backfill records deterministically:
    - if account id `'cash'` exists → `'cash'`;
    - else if exactly one local cash-type account (`isCashAccount` / normalized cash account metadata, include archived) exists → its id;
    - else leave `accountId: null`.
    - Do not mutate other fields; don't enqueue sync for backfill.
  - Keep upgrade idempotent/non-destructive; update `specs/project-spec.md` DB version 22 and store schema.

### A2 — IDB CRUD and UUID migration (`src/lib/idb.ts`)
- Add account-scoped reads: `getCashDenominationsForAccountDate(accountId, date)` / retain `getAllCashDenominations` for backup/resync.
- New writes (`addCashDenomination` or equivalent) require `accountId` (non-null) and store it.
- Replace broad `deleteCashDenominationsByDate(date)` usage with account-scoped `deleteCashDenominationsByDate(date, accountId)` (or new `deleteCashDenominationsByAccountDate(accountId, date)`) — only deletes matching rows; update all callers/tests; keep a full-clear only for import/clear flows where intended.
- `ensureUuids()` legacy slug→UUID migration: include `cashDenominations` records in account remapping (remap `accountId` `'cash'`/slug→UUID, queue payloads `accountId`, and `remapSnapshot` backup snapshots) — otherwise non-UUID `account_id` breaks Postgres UUID casts. Add tests.
- Backup/import normalization:
  - `normalizeBackup`/`importAllData` normalize old records missing `accountId` (null/legacy preserve; apply same single-cash fallback if safe or null).
  - Backup v2 round-trips `accountId`.
- CSV/dataset replacement: audit `importFromCsv`/`dataset-replacement.ts`; CSV currently clears `cashDenominations` and snapshot uses `[]` — preserve that contract but ensure types/schema/index/new field handled (tests updated as needed). No new CSV column unless scope requires; document.

### A3 — Sync (`src/lib/sync.ts`)
- `FIELD_MAP` already maps `accountId: 'account_id'`; verify managed write/pull.
- **Do not send `accountId: null/undefined`** for cash denominations on create/update: strip omitted/null key from payload so it cannot clear an existing remote scope; new local rows always have accountId. Explicit non-null accountId must round-trip read-back.
- Fix `preparePayloadForRemote` `hasBalanceSnapshotShape` false positive: cash-denomination payloads with `account_id`/`date`/`denomination`/`count` must not be rewritten with balance snapshot fields (`value`, etc.). Narrow shape check/exclude denom shape.
- Pull merge for existing local rows: cash denoms have no `updated_at`; adopt remote `account_id` onto existing local row when local `accountId` is null/undefined and the local row has no pending queued entry, even if timestamp comparison is NaN; preserve local non-null and queued rows. Add tests.
- `resyncAll`/REENQUEUE order already includes cashDenominations; ensure payload has accountId.
- Fixed quota/backup/sync tests.

### A4 — UI (`CashDenominationInput.tsx`, `/available-balance`, `ReconcileDrawer.tsx`)
- `CashDenominationInput` requires `accountId`:
  - Include accountId in `scopeKey` and both load/save/delete filtering (`date` + `accountId`).
  - Load only matching account rows; later-save-wins semantics per account.
  - Save deletes only this account+date's prior rows and adds new rows with `accountId`; preserve coherent plain-total authority/fallback/carry behavior from v0.37.0 (source `'load'` never overwrites saved plain total; plain save clears only that account/date breakdown).
- `/available-balance` and `ReconcileDrawer`:
  - Remove the single-active-cash guard; each cash account row shows its own scoped denomination mode/picker (archived cash accounts remain reconcilable per archived rules, with their own scope).
  - Plain-total save clears only that row's account+date denomination rows.
  - Legacy `accountId: null` rows: do not attribute them to any account; ignore in per-account picker/save/delete (preserve in storage/backup; document optional future resolution). Do not show a row's picker using another account's/legacy unscoped rows.
  - `CashDenominationInput` `saved` flag resets on account/date/scope change.
  - Preserve hidden amounts (counts/labels visible; monetary totals masked), 320–1280 layout/no overflow, focus/ARIA/touch.
- `scripts/check-supabase-schema.mjs`: add `cash_denominations` table/column check (e.g., select `account_id` limit 1) labeled migration `022_cash_denomination_account_scope.sql`.

### A5 — Tests
- New/updated Jest: `idb-upgrade-v22.test.ts` (fresh v0→v22 index; v21→v22 backfill single-cash/`cash`/multi-cash null; rows/queue untouched), idb CRUD scoped delete/add, backup roundtrip old/new, `ensureUuids` remap, sync payload shape/omitted-null/pull merge tests, `CashDenominationInput` per-account tests, `available-balance` multi-cash independent counts/plain clear, `ReconcileDrawer` per-account, archived cash.
- E2E update/extend: `e2e/retention-ux-pass.spec.ts` R8 (multi-cash now allowed independently) and/or new `e2e/cash-account-scope.spec.ts`: two cash accounts same date independent breakdowns, plain save clears only own breakdown, reload persistence, legacy null rows ignored, 320/390 overflow, Light/Twilight.
- SQL already verified; no schema change.

---

## 3. Track B — Overview liability Pay Card shortcut

- Add optional callback `onPayLiability?: (account: Account) => void` to `AccountsSnapshot` (or equivalent wiring); in `MonthlySummaryCard`, use `useQuickAdd()` and compute transfer category from `useCategories()` (`categories.find(c => c.type === 'transaction')?.name ?? 'Transfer'`). Extract a small shared helper (or reuse logic from `/accounts`/`/accounts/detail`) for `Pay <name>` prefill: `{ type:'transaction', toAccount: account.id, category: transferCategory, description: 'Pay <name>' }`, so Overview/Accounts/Detail don't drift.
- Render compact `Pay Card` action only when: account exists, `!isArchivedAccount(account)`, `isLiabilityAccount(meta)`, and `toDisplayLiabilityBalance(row.endingBalance).amountOwed > 0` (hide for assets, archived, paid-off/overpaid, `_orphaned`/rollup/TOTAL). Use `getPayLiabilityLabel(meta.accountType)` for the visible `Pay Card` / `Pay BNPL` / `Pay Loan` label; label-in-name-friendly accessible name `${visibleLabel} for <account name>` (e.g. `Pay Card for BPI Visa`). Keep row structure/order unchanged; place action alongside account link/secondary line; ≥44px height below `lg`, compact `lg:min-h-9`; token styles/focus ring; no nested interactive issues.
- Click opens QuickAdd prefilled (no write until Save); existing QuickAdd archived/sticky/default sanitization prevents self-transfer (ensure `fromAccount` clears if equal to destination or no account selected). Cancel writes nothing.
- Record **DD-123** in `DESIGN_DECISIONS.md` (inline liability action exception under DD-110/111; no density/order change); update `DESIGN.md` Overview section.
- Tests: `AccountsSnapshot` unit (or `MonthlySummaryCard.test.tsx` with QuickAdd mock) plus E2E (desktop + mobile): button visible only for active owed cards; hidden for asset/archived/overpaid; opens QuickAdd with To Account prefilled/no From==To; Cancel writes nothing; Save flow optional; locked Overview order E2E still passes; 320/390 no overflow.

---

## 4. Track C — PWA install hint + offline app-shell service worker

### C1 — Add-to-Home-Screen hint
- Add client component(s) under `src/components/layout/` (e.g. `InstallHint.tsx` + small prompt-capture module/component mounted from `layout.tsx`). Module/component captures `beforeinstallprompt` early; standalone detection via `matchMedia('(display-mode: standalone)')` + `navigator.standalone`.
- Show a dismissible inline hint **only** when: not standalone, not dismissed in device localStorage (try/catch), app has data/transactions (avoid cluttering empty/first-run setup), and either `beforeinstallprompt` is available or iOS/Safari-like fallback guidance is appropriate. Place it above the Overview dashboard sections (outside locked section order; does not reorder/collapse hero/budget/etc.) or in a global shell slot that doesn't disrupt locked layout — choose a compact banner above page main/Overview hero; document placement in DD-125; verify locked Overview order/DOM E2E still passes.
- Content: concise `Install Expense Tracker for faster access` + `Install` button (call captured `prompt()`, handle `userChoice`/unavailable) or platform-neutral instruction (`Use your browser menu → Add to Home Screen`); `Dismiss` button; both ≥44px below `lg`, tokens/AA/focus, role/status as appropriate; dismissal persists device-local; no layout jump/overflow 320–1536; no push permissions request.
- Tests: unit (standalone suppression, dismissed persistence, prompt available/absent, no window SSR crash) + E2E event simulation/dismissal/visibility conditions.

### C2 — Offline app-shell service worker
- Build-time generated SW: add `scripts/generate-sw.mjs` (or equivalent) run as the explicit final step of `npm run build` (`next build && node scripts/generate-sw.mjs`; `vercel.json` sets plain static mode `framework: null` + `buildCommand`/`outputDirectory`) so static export/Vercel/`playwright.prod.config` builds include `out/sw.js`. Generate versioned cache name from app version + content hash; emit `out/sw.js` with precache manifest:
  - Precache all exported route HTML files (`out/**/*.html` incl. `/`, `/transactions/`, `/accounts/`, `/accounts/detail/`, `/plan/`, `/settings/`, `/available-balance/`, `/stocks/`, `/payout/`, `/login/`, `404.html`/offline fallback as appropriate), `/manifest.json`, `/icons/*`, and same-origin `/_next/static/*` assets (all generated chunks/CSS/fonts) so cold offline loads work.
  - Install: `cache.addAll` with resilient handling; `self.skipWaiting()`.
  - Activate: delete old cache versions, `self.clients.claim()`.
  - Fetch:
    - Ignore non-GET and cross-origin requests entirely (never cache Supabase/auth/foreign origins).
    - Navigation requests: network-first with cached matching URL/`index.html` fallback; fallback cached `/`/offline page if route not cached; preserve `?_rsc`/`.txt` internal requests (network-only or cached exact without returning HTML for RSC requests).
    - Same-origin precached static assets/hashed `/_next/static/*`: cache-first, fallback network; update cache if needed.
    - Do not cache API/JSON user data; IndexedDB remains source of truth.
  - Update policy: new SW activates on install (`skipWaiting` + `clients.claim`), old caches deleted; do **not** auto-reload open pages mid-form; new shell applies on next reload/navigation. Document.
- Registration: client-only component mounted in `layout.tsx` (outside auth gate or safe anywhere, SSR-safe), register only in production/static deployment (`process.env.NODE_ENV === 'production'` and supported); use `/sw.js?v=<APP_VERSION>`; catch errors and expose no UI unless update/offline needed; avoid registering in dev/jest; cleanup listeners.
- Verify `serve-static.mjs` serves `out/sw.js` with correct scope; update `playwright.prod.config.ts` `testMatch` if adding prod offline spec (or add to existing static test selection) and `e2e` commands/docs.
- Tests:
  - Unit tests for pure helpers/cache naming/install hint (if extracted).
  - New Playwright static-export E2E `e2e/offline-app-shell.spec.ts` (Chromium with prod config/out server): seed data, load online, wait for SW ready/active/controller (reload once online if needed), confirm cached routes/assets, set offline (`context.setOffline(true)`), reload `/` and navigate/reload another precached route (e.g. `/transactions/`, `/plan/`), assert app renders, local IndexedDB data visible, no unhandled errors; verify cross-origin requests are not cached/attempted unexpectedly; restore online. Test install hint visibility/dismissal and standalone suppression (via CSS media emulation/init script if practical).
  - Manual/devtools note in docs: SW requires production build + HTTPS/localhost; dev server does not register.

### C3 — Docs/decision
- DD-125: A2HS local hint + offline app-shell service worker with versioned cache/update policy; push notifications explicitly declined (not parked).
- Update `README.md` (offline/service worker/install, deployment, commands), `ARCHITECTURE_MAP.md` (routes/shell/service worker/build/verification), `docs/design-audit.md` (offline/PWA checks, seed matrix), `specs/e2e-testing-playwright.md` (new offline spec), `specs/project-spec.md` (current status/offline claim), `specs/retention-ux-pass.md` parked notes. No backend/push.

---

## 5. Docs, register, version

- Add DD-123/DD-124/DD-125 to `DESIGN_DECISIONS.md` + conflict log; update DD-121 to note single-cash guard retired by DD-124 (other clauses active); preserve read-first protocol.
- Record migration `022` operator-reported applied to live Supabase on 2026-12-31 with the verification evidence from the user (column/index/FK/functions present, anon revoked, no legacy rows backfilled) in specs/ARCHITECTURE_MAP/README/state; clarify local tests do not independently verify live state.
- Create spec `specs/cash-scope-paycard-pwa.md` (this plan + verification), update `specs/README.md` index, `specs/project-spec.md` (release `0.38.0`, DB version 22, CashDenomination schema/accountId, updates), `specs/available-balance.md` (per-account scoping, remove guard), `DESIGN.md`, `ARCHITECTURE_MAP.md`, `specs/state.yaml`.
- Run `npm run version:bump minor` (0.37.1 → **0.38.0**); update test counts/observed results.
- `scripts/check-docs.mjs` if needed for new docs links; `check:schema` addition above.

---

## 6. Binary acceptance rubric

| ID | Check | Pass condition |
| --- | --- | --- |
| R1 | IDB v22/index/backfill | Fresh DB creates `by-account-date` index; v21→v22 upgrade preserves records/queue, adds index, backfills single-cash/`cash` rows, leaves ambiguous rows null; `DB_VERSION=22`; docs DB version 22. Unit tests. |
| R2 | Scoped CRUD & UUID | `CashDenominationInput`/idb save/load/delete keyed by `accountId+date`; plain-total clear removes only that account/date rows; legacy null rows untouched/ignored; `ensureUuids` remaps legacy `'cash'` denom accountId/payload/snapshot. Unit tests. |
| R3 | Sync/backup/CSV | Sync payload includes non-null `account_id`, omits null/undefined, not misclassified as balance snapshot, pull adopts remote accountId onto unresolved unqueued local rows; backup round-trip preserves `accountId`; existing CSV/dataset contracts intact. Unit tests. |
| R4 | Multi-cash UI | Two cash accounts show independent denomination pickers/breakdowns/save/clear/plain totals; single-cash guard removed; archived cash scoped correctly; 320/390/1280 no overflow; masking/plain-fallback coherence preserved. Unit + E2E. |
| R5 | Overview Pay action | Only active owed liability rows show accessible compact Pay action; opens prefilled QuickAdd transaction with no write until Save and no From==To; hidden for asset/archived/overpaid; locked Overview order/density E2E still passes; ≥44px below lg; 320/390 overflow-free. Unit + E2E. |
| R6 | Install hint | Shown only non-standalone + eligible data + not dismissed; prompt path works when event captured; fallback guidance otherwise; Install/Dismiss accessible/44px; persistence and no SSR crash; no push permission. Unit + E2E/manual. |
| R7 | Service worker/cache | `npm run build` emits `out/sw.js` with versioned cache and precache manifest; SW registers prod-only, same-origin GET only, never caches cross-origin/Supabase/API; old caches cleaned; offline reload/navigation of precached routes works from static server with Chromium; online behavior unchanged. E2E. |
| R8 | Docs/version/governance | DD-123/124/125 + DD-121 note + conflict log; migration 022 applied state recorded accurately; new spec/index/state/map/README/DESIGN/available-balance/pwa docs updated; 0.38.0 consistent; check:docs/check:version pass. |
| R9 | Regression gate | Full lint/tsc/Jest/build, targeted Playwright (existing + new cash scope/Pay/offline specs; chromium+mobile, prod static where applicable), SQL verifier still passes; no unintended schema/API/writer changes; no weakened tests; Design Checker/review findings addressed. |

---

## 7. Verification commands

From `/home/user/.paseo/worktrees/33zbudps/expense-pwa-cash`:

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
# Verify out/sw.js + cache manifest emitted
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test e2e/retention-ux-pass.spec.ts e2e/ux-decisions-pass.spec.ts e2e/ux-quality-pass.spec.ts e2e/ux-quality-pass-2.spec.ts e2e/phase2a-typed-accounts.spec.ts e2e/overview-redesign.spec.ts e2e/quick-add-summary.spec.ts e2e/accessibility-revamp.spec.ts e2e/cash-account-scope.spec.ts e2e/overview-pay-card.spec.ts --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
# Prod static offline/A2HS spec (Chromium) after build, e.g.:
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test e2e/offline-app-shell.spec.ts --config=playwright.prod.config.ts --workers=1 --retries=0 --reporter=list
npm run check:version
npm run check:docs
python3 supabase/tests/022_cash_denomination_migration_test.py
```

Include any new spec names actually added; add prod config coverage as needed. Stop servers/processes. Run Design Checker/review after implementation; resolve findings before commit. Builder does not commit/push/deploy.

---

## 8. Handoff notes / resolved blockers

- Legacy `accountId: null` rows: keep in storage/backup; not attributed to any account in UI; never overwritten by another account's save. New writes always include accountId.
- Local index: add `by-account-date` alongside `date`; `deleteCashDenominationsByDate` becomes account-scoped (`date, accountId`) with all callers updated.
- Sync: omit null accountId; special pull merge for missing `updated_at`; no clearing remote scope from unresolved local rows.
- DD-123 explicit Pay CTA exception; keep section order/density; visibility named `Pay ...` accessible.
- Offline SW: build-time generated precache manifest for all routes/assets; versioned cache; skipWaiting/clients.claim, no auto-reload; fetch network-first for navigations, cache-first for precached static; never cache cross-origin/API; registration production-only.
- Migration 022 already live/operator-verified (user reported: column/index/FK/functions OK, anon revoke applied, 0 rows in table); record accurately but do not claim local verification of live state.
- If any item conflicts with an Accepted decision or needs product approval, stop and report.

### Follow-up fixes (2026-12-31 review/Lead/Design Checker)

- **Offline SW completeness:** install now fetches every emitted `PRECACHE_URLS` entry with bounded concurrency + retries, verifies each cached entry, and only then calls `skipWaiting()`; any still-failing URL deletes the partial cache and rejects install so the browser retries instead of activating an incomplete shell. E2E parses emitted precache URLs, asserts all exist in cache, seeds/asserts stale cache deletion on activate, and asserts a newly controlling worker does not auto-reload an open page.
- **Malformed legacy accounts:** `resolveCashDenominationFallbackAccountId` and `isCashAccount` tolerate missing/non-string account name/id fields in v22 upgrade and backup import; regression tests cover malformed accounts (including empty `cashDenominations` arrays).
- **Legacy null E2E assertion:** `e2e/cash-account-scope.spec.ts` asserts real `[data-testid^="cash-denomination-region-"]` DOM absence before toggles and verifies legacy null rows stay stored/untouched/not attributed while archived cash keeps its own scoped picker.
- **Pay action accessible names:** visible `Pay Card`/`Pay BNPL`/`Pay Loan` labels with label-in-name-friendly `aria-label="${visibleLabel} for <account name>"`; tests/specs/DD-123 updated.
- **Install hint no layout jump (Design Checker Low):** `InstallHint` is a non-flow fixed/floating toast (bottom-right desktop `md+`, above mobile BottomNav/safe-area, `z-[25]` below BottomNav/modals/QuickAdd) with pointer events on the card only; showing/dismissing does not displace hero/main content at 1280/390/320 Light/Twilight, remains dismissible/accessible/44px below `lg`, never covers BottomNav, and iOS/Safari fallback shows guidance + Dismiss only (no Install button). E2E asserts main/hero box invariance before/after hint show and dismissal.
