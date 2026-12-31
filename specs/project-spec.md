# Unified Project Spec — mobile-expense-tracker v2.0

> Project overview; detailed feature contracts are linked from the [specs index](README.md).
> Compiled: 2026-11-04. Status: all Phase 1 and Phase 2 features done.

---

## 1. What This Is

A **local-first personal finance PWA** that replaces a Google Sheets budget tracker. Data lives in IndexedDB on-device (works fully offline, plus installable app-shell/service worker). Optional Supabase cloud sync for cross-device use. Actively used since June 2026; current release: `0.39.0` ([`APP_VERSION`](../src/lib/version.ts), IDB v22, migrations through `022`; v0.39.0 is the QuickAdd deferred polish pass (DD-127–DD-130) on unchanged schema/IDB/sync/writer/API contracts: entry-surface `Expense`/`Income`/`Transfer` labels + `Save Expense`/`Save Income`/`Save Transfer` while account-flow metrics stay `Inflow`/`Outflow`, template picker close/clear/focus/Escape/status + compact panel focus, single-line template chips with masked `title` matching `aria-label`, searchable From/To/Category rails at ≥7 options with inline panel/one-open/Escape/ARIA/focus/validation rules, setup-notice links as atomic 44px rows with ≥8px gaps; v0.38.2 was the QuickAdd UX pass (DD-126) on unchanged schema/IDB/sync/writer/API contracts: active-editing `hideAmounts` reveal/re-mask + hidden prefix, compact `<md` keypad-collapsed default/focus/keyboard mutual exclusion/scroll-into-view, validation field targeting + `quick-add-error` ARIA, keypad toggle `aria-controls` + neutral `Done`; v0.38.1 was a deployment/build-wiring patch making `out/sw.js` generation an explicit `npm run build` step and configuring `vercel.json` as plain static mode (`framework: null`, `buildCommand: npm run build`, `outputDirectory: out`), with self-hosted fonts from v0.38.0; v0.38.0 is the cash scope/Overview Pay/PWA offline pass (DD-123–DD-125): per-account `cashDenominations.accountId` client adoption with IDB v22 compound index/backfill/scoped CRUD/UI and sync omit/pull-adopt rules, narrow Overview liability Pay action with shared QuickAdd prefill, install hint + build-generated versioned offline app-shell service worker (push declined); migration `022_cash_denomination_account_scope.sql` unchanged and operator-reported applied to live Supabase 2026-12-31 (column/index/FK/functions OK, anon revoked, 0 legacy rows in table; not independently verified locally). v0.37.1 added the local/reviewable migration `022` backend prep; v0.37.0 was the retention/discoverability UX pass (DD-116–DD-122); v0.36.0 UX decisions (DD-114/DD-115); v0.35.2/v0.35.1 UX quality passes; `019` and `021` are reviewable local and **not applied to staging**; personal Supabase docs record operator-reported `019` applied 2026-12-27 and operator-verified `020_lockdown_non_managed_writes.sql` applied 2026-12-29 after `v0.33.0` client rollout).

---

## 2. Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16.2.9 (App Router) |
| UI | React 19.2.4, Tailwind CSS 4 |
| Fonts | Self-hosted latin variable WOFF2 via `next/font/local` (`Plus Jakarta Sans`, `JetBrains Mono`; OFL licenses in `src/app/fonts/`), no build-time Google Fonts fetch |
| Storage | IndexedDB via `idb` v8 |
| Cloud Sync | Supabase (Postgres + Auth + REST) |
| Auth | Supabase Auth (Google OAuth + magic link, invite-only) + local PIN app lock |
| Language | TypeScript strict |
| Unit Tests | Jest 30 + ts-jest + jsdom + fake-indexeddb |
| E2E Tests | Playwright 1.61 (6 dev projects: 3 cross-browser desktop runs plus Chromium mobile/tablet/desktop; separate production-static-export Chromium config; isolated synthetic-auth manual-blocked Chromium config) |
| Linting | ESLint 9 + eslint-config-next |

**No Next.js server-side code.** The static PWA ships no API routes, server components, or server actions. Authenticated browser writes to the six managed tables go through `apply_managed_write` or `replace_user_dataset`, not direct browser table writes. The separately launched [Expense Integration pilot](expense-integration.md) uses its own restricted database role and transaction; it preserves the same generation fence without changing the PWA's Next.js runtime. Migration 010 creates that role restricted when absent and fails closed on an unsafe pre-existing role, including memberships in either direction, direct grants, schema/database `CREATE`, ownership and default privileges, and refuses to reuse a pre-existing `expense_integration` schema. Migration 007 revokes `PUBLIC`'s default `EXECUTE` on the managed-write RPCs so only `authenticated` can reach them; migration 011 repeats that revoke forward-only for databases where 007/009 were already applied. Migration 012 forward-binds `apply_revision_write` creates to `auth.uid()` and repairs replay receipt identity.

Migration 014 adds a read-only `/summary?month=YYYY-MM` action to the same dispatcher: one MVCC snapshot for generation, current expense categories, month expenses and effective budget targets; authenticated current-generation and soft-delete filtering; last-key duplicate target resolution matching the actual `MonthlySummaryCard` map load; a current-expense-category-only plan with historical labels counted as spending only; duplicate current category names counted per category row; exact PHP decimal strings; and `422 domain_error` for non-finite, sub-cent or high-magnitude source money rather than zero or a rounded total.

Migration 015 adds a read-only `/transactions` action to the same dispatcher for bounded ledger history (`date DESC, id DESC`, default `limit=5` up to `20`, `type` in `expense|income|transaction|all`): one MVCC snapshot for generation, rows and account names (`name: null` when missing, deleted or superseded), principal- and filter-scoped opaque hex cursors, `409 dataset_changed` on stale cursors without silently switching datasets, 500-character bounded descriptions and the same exact PHP centavo validation.

The WSL local-only staging profile in [expense-integration.md](expense-integration.md#wsl-local-only-staging-profile) keeps the writer on the developer host's loopback listener and permits only an outbound verified-TLS session to the separate synthetic Supabase staging database. It pins the project CA fingerprint, verifies the project reference and DNS answer, refuses query-string connection overrides, builds the pool only from the parsed values, and runs a full writer-boundary check before listening. A scoped local restore drill is shipped for data-only validation into a new socket-only disposable cluster; synthetic `P3` staging recovery via encrypted R2 backup/restore and operation-key replay (`HS-07`) passed, while production hosted/off-machine recovery remains a separate gate. In the synthetic staging pilot, `P3` passed `HS-01`–`HS-07` under this WSL profile; the separate hosted HTTPS writer (`HS-09`) was deployed on Host 1 on 2026-12-23 as a non-root systemd service behind a loopback-upstream, restricted-path Nginx TLS proxy and passed the hosted HTTPS acceptance checks from the staging network (`HS-09`); `npm run verify:hosted-writer` provides repeatable read-only/synthetic-write checks, and on 2026-12-24 simulated-Telegram, live 1-sender staging-bot HTTPS delivery, and staging PWA cloud-to-device re-sync all passed over the hosted writer. Synthetic staging remains on `001`–`018` (`019` not applied there). Personal Supabase docs record `001`–`018` with operator-reported `019` applied 2026-12-27 (not independently re-verified from this environment). Household Assistant docs record the Host 1 single-household personal cutover passed `G1`–`G12` on 2026-12-26 (writer active on loopback behind Nginx TLS, isolated household-bot, backup/health timers, rollback snapshot); the personal PWA production deployment serves `v0.38.0` (PR #26 merged 2026-12-31; earlier PR #22/#23/#24 merged 2026-12-29; public origin `https://mobile-expense-tracker-tau.vercel.app`; `v0.38.1` patch adds `out/sw.js` build/output wiring; operator applied `020_lockdown_non_managed_writes.sql` on 2026-12-29 with SELECT-only grants verified). Authenticated live sync and Host 1 bot smoke remain operator follow-ups (not verified here).

**Precision Passbook Revamp — Phases 1 (`v0.24.0`), 2A (`v0.25.0`), 2B (`v0.26.0`), & 3 (`v0.27.0`, 2026-12-24–25):**
- **Phase 1 (`v0.24.0`):** Implemented on IndexedDB v16 (zero schema/sync/bot API change). Adds unified `max-w-6xl` client-side `<Link>` navigation (`Overview`, `Accounts`, `[+]` `QuickAddSheet`, `Ledger`, `Plan`, header gear `Settings`), static-export-safe `/accounts/detail/?id=<uuid>` derived passbook statements (`OUT (-)/IN (+)/Balance` default + `Debit/Credit/Balance` toggle), shared mobile+desktop month-keyed `BudgetWatchlist`, signed `current - expected` reconciliation with UUID-safe Cash denominations, TZ-safe month filtering, and raised `20,000`-row CSV import with earliest-date mid-year carry-over retention.
- **Phase 2A (`v0.25.0`):** Upgrades IndexedDB to **v17** and adds reviewable local migration `016_typed_accounts_and_rollups.sql` (**not** applied to frozen `homelog-expense-staging`). Adds typed `Account` metadata (`accountClass`, `accountType`, `includeInSpendableTotal`, `creditLimit`, `statementDay`, `paymentDueDay`, `rollupGroup`), enforces custodial & liability spendable exclusion, separates Spendable Cash / Savings & Goals / Custodial / Credit Owed (`creditOwedWithLimit` utilization) / Net Worth, adds 1-tap `Pay Card` transfers and liability passbook headers (`Charge | Payment | Owed`), excludes internal transfers from aggregate `TOTAL` inflow/outflow, retires `hasDestinationAccount` writes, and migrates legacy `expense` + `toAccount` rows to `transaction` with sync-queue enqueue and a one-time `scopeKey`-safe notice.
- **Phase 2B (`v0.26.0`):** Upgrades IndexedDB to **v18** (16 stores) and adds reviewable local migration `017_payout_plans_and_installments.sql` (**not** applied to frozen staging; zero changes to the 6 CSV-managed tables or bot API). Adds `payoutPlans` and `installmentBills` stores synced via `apply_revision_write` CAS, centavo-exact `payout-plan.ts` engine, fail-closed `usePayoutPlans` / `useInstallmentBills` hooks, rolling `/plan?tab=payout` multi-payout board (account-grouped bills, live `÷4` linked installment sinking, clamped `max(0, net)` savings splits, `+7d` cycle clone, transfer checklist + 1-tap `Prefill Transfer`), and `/plan?tab=bills` CC/BNPL installment tracker (`+1 Paid`, half/shared totals), preserving legacy `/payout`.
- **Phase 3 (`v0.27.0`):** Upgrades IndexedDB to **v19** and adds reviewable local migration `018_phase3_ledger_semantics.sql` (**not** applied to frozen staging) alongside the Household Assistant `contract-change` for `/summary` & `/ledger`. Adds contra-expense refunds (`entryKind: 'refund'`), atomic transfer fees (`feeAmount`, `feeCategory`, `feeCategoryId`), explicit inline-confirmed reconciliation adjustments (`entryKind: 'reconciliation_adjustment'`), category UUID identity (`categoryId` on transactions & budget targets with atomic rename propagation and UUID-safe delete guard), and aligned SQL/PWA budget target precedence. See [credit-debit-revamp.md](credit-debit-revamp.md).
- **UI/UX & Accessibility Revamp (`v0.29.0`):** Closes the Design Checker audit (B1–B3, H1–H9, M1–M5, L1) on unchanged IndexedDB v19 and sync/auth contracts. Adds shared `useDialogBehavior` focus trap/scroll lock and styled `ConfirmDialog` (zero `window.confirm`; compact inline pair-confirmations remain for plan/bill rows and reconciliation adjustments), confirmed-dialog re-verification of verified scope/owner, accessible mobile menu/tabs/table captions/scopes/real passbook expand buttons, skip link + `<main id="main-content">` across app/auth/lock/loading states and single-owner bottom clearance, URL-synced Settings/Stocks sections, keyboard Move up/down reordering, AA contrast tokens + `color-scheme` + reduced motion, valid PNG PWA icons/manifest, neutral liability balance display (starting and ending) with positive-owed input mapped to canonical signed snapshots, typed Cash Wallet denominations on `/available-balance`, scoped save status, plain copy, 44px core touch targets, and 320px Stocks overflow fix. See [ui-ux-accessibility-revamp.md](ui-ux-accessibility-revamp.md).
- **Hide Archived Accounts from Pickers (`v0.30.0`):** Upgrades IndexedDB to **v20** and adds reviewable local migration `019_account_archive_hide.sql` (**not** applied to frozen staging). Adds optional raw `Account.archived` / required normalized boolean with IDB v19→v20 backfill, sync/backup/CSV preservation, active-only new-entry pickers (QuickAdd, create transaction, new payout rows/targets, new installment bills) with per-reference `(Archived)` preservation on edits, QuickAdd loading-safe archived sanitization/error/submit guard, archived Accounts shortcut/prefill guards, Settings `Hide from pickers` checkbox and `Archived` badges, and unfiltered historical/reporting/reconciliation views. No bot/Expense Integration contract change. See [account-archive-hide.md](account-archive-hide.md).
- **Overview Tab Redesign (`v0.31.0`; layout/order superseded `v0.32.0`):** Overview-only visual/UX hierarchy change on unchanged IndexedDB v20 and sync/auth contracts. Keeps `MonthlySummaryCard` as orchestrator and extracts `OverviewHero`, compact all-breakpoint `AccountsSnapshot` (all four values per account, archived accounts visible, no wide table; full width below the desktop top pair), moved `RecentTransactionsStrip` (non-truncating date), compact `BalanceSheetSummary` (no Saved-this-month formula memo; nowrap figures), unified Expense-first `CategoryBreakdown` on all viewports (named region + groups), and optional Overview-only `BudgetWatchlist` health summary + alert-first ordering + inline `Budget Targets` editor in the watchlist slot (focus-managed) with `/plan` defaults unchanged. Preserves month/budget/migration/empty/loading/hidden-amount/liability contracts with no new dependencies or math changes. See [overview-redesign.md](overview-redesign.md).
- **Design Review Fixes + Overview Trend Charts (`v0.32.0`):** On unchanged IndexedDB v20/sync/auth and with no new dependencies, fixes all high/medium 2026-12-29 design review findings and adds dependency-free Overview trends. Adds pure `trends.ts` trailing 6-month series, `CashFlowTrendChart` paired Income/Expense bars with sr-only summary/table and month selection, `BalanceSheetSummary` optional Net Worth sparkline/delta, and the new locked Overview order **Hero → Budget/editor → Trend → Recent → Balance → Accounts → Breakdown** (desktop left Budget+Trend, right Recent+Balance; full-width Accounts+Breakdown below; mirrored loading skeleton). `hideAmounts` masks all values and withholds proportional chart geometry (flat neutral bars/muted baseline). Also fixes Available Balance pristine neutral state/zero writes/explicit-0/drafts and updates the stale spec (`current - expected`, explicit Post Adjustment), shows Ledger KPI StatCards at all widths, raises interactive touch targets to ≥44px below `lg` with compact desktop (`min-h-11 … lg:min-h-9`, `h-11 w-11 lg:h-9 lg:w-9`), adds QuickAdd fixed header + scrollable body + sticky Save footer and chip-rail fades/auto-scroll/reduced-motion respect, removes zero/inactive row opacity in favor of AA ink tokens, stacks legacy `/payout` person rows below `sm`, and makes Stocks ticker catalog fetch lazy/online-only with AbortController cleanup, a single empty state, and non-wrapping `+ Add Ticker`. Second 2026-12-29 Design Checker follow-up also closes mid-figure KPI wrapping in `/accounts` and passbook Statement Summary (nowrap + single-column under 360px), mixed owed/overpaid credit coloring, sibling `/accounts?tab=reconcile` + `ReconcileDrawer` pristine/liability parity, wider Available Balance input/placeholder, remaining below-lg touch targets (passbook expand, payout/installment modal fields, reconcile date), Settings card/table `lg` breakpoint, bounded scroll + sticky footer for PayoutPlanEditorModal, left-aligned mobile BudgetWatchlist summary, no inactive installment-bill opacity, non-breaking overpaid `Credit` badge, and 3-column trend month buttons at 320px. See [overview-trend-charts.md](overview-trend-charts.md), [available-balance.md](available-balance.md), [payout-calculator.md](payout-calculator.md), [quick-add-sticky-defaults.md](quick-add-sticky-defaults.md), [phase-2-investments.md](phase-2-investments.md), [ui-ux-accessibility-revamp.md](ui-ux-accessibility-revamp.md).
- **Sync & Conflict Hardening (`v0.33.0`):** On unchanged IDB v20, removes all silent direct PostgREST DML fallback for the six revision-protocol stores and adds `blockReason: 'upgrade'` for missing/unavailable RPC, `42501`/HTTP 403, or remote rows lacking numeric revisions; missing local numeric revisions resolve through read-only `SELECT` (satisfied/backfill/RPC/manual/revision/upgrade). Every local `delete*` (all 11 APIs including cascades and bulk-by-date) atomically archives a `local-delete` snapshot with recovery helpers; acknowledged deletes clean the snapshot; tombstoned cloud rows restore only as new UUID copies. `resyncAll()` covers all 14 stores in `REENQUEUE_ORDER` preserving the existing queue; `backgroundSync()` gates `last_sync_time` on all-pull success + empty queue + applied marker. New Cloud Sync UI presents a deterministic unified state priority, local-only read-only card, itemized Needs your decision cards with Local-vs-Cloud comparison and two-way/bulk actions, Recently removed by sync recovery, accurate dialogs, focus/live-region/ARIA/touch/contrast rules, and scope-fenced `sync-complete` refresh in `useStocks`, `useCategories` and `/available-balance`. Adds the fail-closed, idempotent, local/reviewable migration `020_lockdown_non_managed_writes.sql` (deploy client first, then apply migration; personal production operator-applied 2026-12-29 with SELECT-only grants verified, frozen staging unapplied) plus deterministic Playwright `seedSyncScenario` fixtures for all 10 UX states. See [sync-conflict-hardening.md](sync-conflict-hardening.md).

- **Budget UX Improvements (`v0.35.0`):** Presentation, editing workflow, and budget-target scope selection on unchanged IndexedDB v21/sync/writer contracts. Adds one shared `BudgetEditor` (`src/components/summary/BudgetEditor.tsx`) used by Overview and `/plan?tab=budgets`, replacing the watchlist in the same slot with explicit `This month` override vs `Monthly default` global scopes (separate drafts, source badges `Default`/`Override`/`Not set`, draft-only `Copy last month` across year boundaries, inline validation, draft totals/changes, focus management, mobile sticky footer); renames the watchlist to `Monthly Budget` with `Planned`/`Spent`/`Left` or `Over` summary plus exception line, simplified budgeted rows (`₱spent of ₱planned`, real over-budget progressbar ARIA, `At limit`/`Near limit`), unbudgeted `Set budget` action, current-month pacing, collapsed inactive defaults on both routes, and Plan two-column `lg+` category rows. Adds `DESIGN_DECISIONS.md` governance register and seed/E2E coverage. See [budget-ux-improvements.md](budget-ux-improvements.md) and [`DESIGN_DECISIONS.md`](../DESIGN_DECISIONS.md).
- **Cash Scope, Overview Pay Action & PWA Offline Pass (`v0.38.0`):** On IDB v22 (migration `022` unchanged; no Supabase writer/API change) adopts per-account cash denominations: `CashDenomination.accountId: string | null`, compound `by-account-date` index + deterministic v21→v22 backfill (`cash` / single cash account incl. archived / null), scoped `getCashDenominationsForAccountDate`/`addCashDenomination` requiring accountId/`deleteCashDenominationsByDate(date, accountId)`, legacy null rows preserved/ignored, `ensureUuids` accountId/queue/marker remap, backup normalization, sync null-omit + denom shape exclusion + unqueued pull adoption, schema probe check, and independent/archived-cash UI pickers across `/available-balance`/`ReconcileDrawer`/`CashDenominationInput` (DD-124 retires DD-121 single-cash guard; other DD-121 clauses remain active). Adds narrow Overview liability-row inline Pay action on `AccountsSnapshot` (visible only active non-archived owed liability; label-in-name-friendly accessible name `${visibleLabel} for <account name>` (visible `Pay Card`/`Pay BNPL`/`Pay Loan` label included); opens shared QuickAdd prefill with no write until Save and no self-transfer; DD-123 exception preserving locked Overview order/density DD-004/110/111). Adds device-local dismissible non-flow fixed/floating install hint (non-standalone + data + captured `beforeinstallprompt` Install+Dismiss or iOS/Safari fallback guidance+Dismiss; no push; zero layout displacement) and build-generated versioned offline app-shell SW `out/sw.js` (v0.38.0 via npm `postbuild`; v0.38.1 makes generation an explicit `npm run build` chain `next build && node scripts/generate-sw.mjs` with `vercel.json` plain static mode `framework: null` + `buildCommand: npm run build` + `outputDirectory: out`; complete bounded-concurrency/retried precache of route HTML/manifest/icons/`_next/static` that deletes partial cache and fails install before `skipWaiting` on any failure, versioned cache, `clients.claim`/old-cache cleanup/no auto-reload, same-origin GET only, never caches cross-origin/Supabase/API/RSC as HTML, navigation network-first cached fallback, static cache-first; production-only `/sw.js?v=<APP_VERSION>` registration; DD-125 push declined). New unit tests + `e2e/cash-account-scope.spec.ts`, `e2e/overview-pay-card.spec.ts`, `e2e/offline-app-shell.spec.ts` (prod config); version `0.38.0`; v0.38.1 deployment patch. See [cash-scope-paycard-pwa.md](cash-scope-paycard-pwa.md).
- **QuickAdd UX Pass (`v0.38.2`, DD-126):** On unchanged IDB v22/schema/migration/sync/writer/API contracts (no new dependencies), fixes QuickAdd masking/focus/validation/ARIA defects: active Amount+keypad editing session reveals raw Amount draft + `₱` prefix under `hideAmounts` only while active and re-masks on keypad Done (including zero prior keypad interactions), Hide pad, collapse, close, outside focus or pointer/touch interaction (document `pointerdown`/`focusin`, independent of blur for Date/Note/template controls), and hideAmounts toggle-on; prefix hidden while masked; inline preview stays `= ****`; fee/template masking intact; any `hideAmounts` open (empty or Repeat/template/due prefill) focuses the heading and stays masked, and only desktop/non-compact with hideAmounts off autofocuses Amount. Compact `<md` (`max-width: 767px`) defaults keypad collapsed (`Keypad` toggle) while `md+` stays expanded; compact/coarse pointer opens focus the heading (no Amount autofocus), focusing native Amount collapses the custom keypad, opening keypad blurs Amount and waits for keypad interaction before revealing masked prefill, and opening scrolls Amount+keypad into `quick-add-scroll-body` (reduced-motion aware, no page/body/horizontal chip scroll); collapsed keypad unmounts and Done moves focus inside the trap to the Keypad toggle. Compact spacing keeps a default open without due banner/setup notice (geometry fixture without templates) at 390×844 showing Amount + From + Category and at 320×640 showing Amount + From fully with Category heading beginning, sticky Save visible, unclipped keypad, zero overflow (templates/due banner/setup notice can push content lower). Broken-template chips never widen/pan the scroll body (`relative` track, combined `aria-label`, `overflow-x-hidden` body). Adds `validateTransactionFormWithField` (`{ message, field }`, same exact messages; `validateTransactionForm` string API preserved for Edit) and client-side submit targeting: `#quick-add-error` linked via `aria-describedby`/`aria-invalid` on inputs and `aria-describedby` on chip rail groups, scroll/focus invalid target (Amount/Date/Fee inputs, selected/first chip, setup-notice fallback, same-account → To, both-accounts → From) after footer render/reduced-motion aware, with visible token focus rings on programmatic targets, while neutral due/source guidance and async save errors never steal focus; alert/status live semantics preserved. Keypad wrapper `id="quick-add-keypad"` with toggle `aria-controls` only while open; neutral `Done` while footer Save stays sole primary. Outflow/Inflow rename, template picker shapes, chip wrap/search remain deferred. New `TransactionFormFields.test.ts`, expanded `QuickAddSheet.test.tsx`/`NumericKeypad.test.tsx`, new `e2e/quick-add-ux-pass.spec.ts`; docs/version `0.38.2`. See [quick-add-ux-pass.md](quick-add-ux-pass.md).
- **QuickAdd Deferred Polish Pass (`v0.39.0`, DD-127–DD-130):** On unchanged IDB v22/schema/migration/sync/writer/API/dependency contracts, implements the deferred QuickAdd items: (1) shared `TRANSACTION_TYPE_LABELS`/`getTransactionTypeLabel` makes QuickAdd tabs/submit `Expense`/`Income`/`Transfer` + `Save Expense`/`Save Income`/`Save Transfer` and Settings Templates badges/options `Expense`/`Income`/`Transfer` + `Refund` (refund stays under Expense, stored enum/entryKind unchanged) while `AccountsSnapshot`/Accounts/`AccountPassbookTable` metrics remain `Inflow`/`Outflow`/`Payments`/`Charges` and passbook math untouched; (2) `All (N)` template picker item selection closes/unmounts/clears search/resets list scroll/removes `aria-controls`/announces `Selected template “<name>”.` and moves focus one-shot to `All (N)` (fixed or compact/coarse variable) or Amount (desktop fine variable), manual toggle-off clears/keeps trigger focus, compact/coarse open focuses picker region (`tabIndex=-1`, visible token ring) rather than search, first Escape collapses picker/clears/restores `All (N)` and stops propagation, second closes QuickAdd; (3) template chips retain single-line truncation (`truncate`, `max-w-[240px]`, name `max-w-[220px]`, amount nowrap, heights/rail unchanged; wrapping/line-clamp rejected by rendered evaluation) and add `title` equal to composed masked `aria-label` (name + formatted/masked amount + broken warning) on chips and picker rows; (4) searchable From/To Account and Category rails appear when selectable options ≥7 (`QUICK_ADD_RAIL_SEARCH_THRESHOLD`), leading non-selected `Search` chip inside `ChipStrip` (same height, `aria-hidden` magnifier, `Search accounts`/`Search categories`, `data-picker-trigger`, ARIA expanded/controls only while open), inline panel below rail in scroll body with search input, case-insensitive trimmed filter over same options (archived accounts excluded, categories by type), polite no-match status, full-width `min-h-11 lg:min-h-9 break-words aria-pressed` result buttons with selected check, at most one panel open across template/from/to/category, open focuses input/scrolls panel into body view (reduced-motion aware), select applies chip semantics/closes/clears/resets/focuses selected rail chip, Escape hierarchy, type/refund/sheet/scope resets, validation collapses panel and targets first/selected option chip (`data-chip-option`), never Search trigger, ≤6-option geometry unchanged; (5) setup-notice links keep exact copy/labels/hrefs/testid/list semantics/notice focus ring/validation fallback as wrapping action rows with `space-y-2`, atomic `inline-flex min-h-11 lg:min-h-9` links, token offset focus ring, AA/no orphan at 320. New `e2e/quick-add-polish-pass.spec.ts` + unit assertions in `QuickAddSheet.test.tsx`/`TemplatesSection.test.tsx`, updated label selectors across existing specs, docs/version `0.39.0`. See [quick-add-polish-pass.md](quick-add-polish-pass.md).
- **Retention & Discoverability UX Pass (`v0.37.0`):** On unchanged IDB v21/schema/sync/writer/API contracts, adds first-run onboarding + discoverability (read-only `GettingStartedChecklist` on empty Overview preserving `No data yet`/existing sentences/exact `Open Settings`; QuickAdd setup notice with Settings deep links + `Add one in Settings` validation suffix; neutral liability-bill source guidance replacing false archived alert; Settings mobile `Categories` hub label; plain Payout empty copy + clear legacy link; Installment accounts deep link; template schedule hint; DD-116). Budget habit/continuity: current-month aggregate pacing line `≈ ₱X/day left for N day(s)` only for clean current-month positive leftovers (masked); draft-only `Use last month's spending` with previous-month refund/fee/categoryId semantics; actionable budgetless prompt; `This month` resets on Overview/Plan/Ledger, visibility/focus month-rollover awareness, and always-visible mobile Ledger month controls (DD-117/DD-119/DD-120). Repeat logging: scope-keyed device-local non-monetary QuickAdd sticky defaults (archived/missing sanitization, no amount/fee/description/date/template, single-option preselect) and Ledger mobile/desktop `Repeat` prefill without writes until Save (DD-118). Reconciliation: Cash defaults to plain total with opt-in/full-width denominations below row/card, coherent `Save Breakdown` persisting breakdown + reconciled balance, carried plain total until counts entered, single-active-cash guard (per-account schema parked), and mobile reconcile sheet on row selection (DD-121). Polish: wrapping identities instead of truncation, single-line desktop template actions, ≥44px installment actions, wrapped Payout cycle rail, accessible broken-template chip indicators, compact mobile Bills summary (DD-122). `e2e/retention-ux-pass.spec.ts` + unit/E2E updates; version `0.37.0`.
- **UX Decisions Pass (`v0.36.0`):** Device-local viewing preference and app-wide monetary-input masking on unchanged IDB v21/schema/sync/writer/API contracts. `TransactionContext` persists `hideAmounts` only in `localStorage['expense_tracker_hide_amounts_v1']` (`'true'`/`'false'`, default `false`) with SSR/hydration-safe post-mount restore, missing/corrupt/storage-unavailable `false` fallback, toggle persistence, and no Supabase/IndexedDB sync or scope-fence change (DD-114). Shared `useMaskUntilFocus` + `Input` `masked` mode + `MaskedInput` generalize DD-113 to every editable monetary input: unfocused hidden fields render empty value/`****` placeholder with no raw draft or currency prefix in DOM/attributes/aria; focus reveals the raw draft, blur re-masks, toggling hidden mode clears active reveals, disabled/readonly fields mask unfocused, and parent drafts/validation/save payloads stay raw (native `required` suppressed while masked with `aria-required` preserved). Audited surfaces: QuickAdd amount/fee, `TransactionFormFields`/`EditTransactionModal` amount/fee, `BudgetEditor`, `ReconcileDrawer` current, Available Balance current/sub-split, `InstallmentBillModal` total/monthly, `StockTransactionForm` amount/price/fees, `DividendForm`/`DividendLog` rate/fee, `TransactionLog` price/fees, Settings `AccountFormFields` starting/owed/credit limit, legacy `/payout` total and amount-mode rows, Templates editor default/fee, and `PayoutPlanEditorModal` income/allocation. Non-monetary fields (names, dates, share quantities, terms/day counts, percentages, ratios, cash denomination counts/static labels, checkboxes/selects) stay visible; `ManageTickers` has no editable price input. Existing hidden-mode tests asserting raw editable inputs were updated to mask-until-focus behavior. New `e2e/ux-decisions-pass.spec.ts` plus expanded unit tests. See [ux-decisions-pass.md](ux-decisions-pass.md).
- **UX Quality Pass 2 (`v0.35.2`):** Residual masking, accessibility, focus, and docs pass on unchanged IDB v21/schema/sync/writer/API contracts. Masks remaining read-only displays under `hideAmounts` (legacy `/payout` totals/warnings/outputs/sub-splits/mobile, InstallmentBillModal Total/monthly preview, StockTransactionForm computed total, QuickAdd + Edit transfer-fee preview, QuickAdd keypad evaluation); v0.35.2 left editing inputs raw, which v0.36.0 supersedes with DD-115 mask-until-focus; CSV error masking redacts amount payloads only and CSV preview shows resolved account names (import mapping unchanged). Restores focus for Ledger row-menu Edit/Delete, inline Available Balance/Reconcile/Installment confirms (Cancel focused first), and `+ Add Ticker`. Resolves dangling `aria-controls` IDREFs (active-only tabs, conditional/hidden targets), replaces mobile passbook nested interactive `role="button"` with a real toggle button, exposes real >100% utilization progressbar ARIA and reconcile `aria-pressed`, fixes `/payout` labels/mode state, raises remaining below-`lg` touch targets, prevents reconcile/Overview/AccountsSnapshot mid-figure wrap, and adds persistent visible labels for Settings account/category and ManageTickers fields. Fixes stale 14-store `resyncAll` counts and specs README table row; updates docs/version `0.35.2`. See [ux-quality-pass-2.md](ux-quality-pass-2.md).
- **UX Quality Pass (`v0.35.1`):** Privacy, correctness, accessibility, and documentation pass on unchanged IDB v21/sync/writer/API contracts. Enforces `hideAmounts` masking across Settings accounts and orphan review, CSV import preview, Portfolio summary, all Stocks displays and Copy Summary clipboard, payout deficit copy, and unfocused `BudgetEditor` target inputs (focus reveals draft, blur re-masks; DD-113). `BudgetEditor` now writes all dirty scopes in deterministic order with combined status and partial-failure refresh/retry without double-write (DD-112), gates Overview editing on available rows, tracks only differing Copy-last-month rows dirty, shows a visible heading focus ring, and keeps a compact sticky footer above BottomNav with reserved scroll margins. IDB `getBudgetTarget`/`setBudgetTarget` now use the same target precedence as budget progress (month > global; categoryId-linked > legacy name; latest updatedAt; updates the winning row). Plan/Accounts/Payout mobile cycle tabs use roving keyboard navigation, Ledger account links are ≥44px below `lg` with spacing, and Twilight Overdue badges use an opaque card fill with danger border for AA contrast. README/project-spec/specs-index truth-up and DD-112/DD-113 governance updates. See [ux-quality-pass.md](ux-quality-pass.md).
- **QuickAdd Templates & Due/Payday Suggestions (`v0.34.0`):** Upgrades IndexedDB to **v21** (18 stores) and adds local/reviewable migration `021_templates_and_occurrence_resolutions.sql`. Adds user-defined `transactionTemplates` (full Phase 3 parity: expense/income/transfer, refund, fee, optional monthly/semi-monthly/weekly/bi-weekly schedule, optional amount) saved inline from QuickAdd or managed at `/settings?section=templates`, with template `ChipStrip` in QuickAdd (first 8 + `All (N)` searchable picker) and archived/missing-reference recovery. Adds derived `Due & Payday` suggestions on Overview (templates + payout paydays + one liability billing-cycle card per account/month; 14-day lookback / 7-day lookahead), explicit **Review & Log** into prefilled QuickAdd with atomic transaction + `occurrenceResolutions` resolution, reversible **Skip/Undo**, possible-match `Mark as logged`, and zero silent/automatic writes. Both new stores sync through `apply_revision_write`; migration `021` extends the whitelist/defaults with fail-closed prerequisites. See [templates-and-due-suggestions.md](templates-and-due-suggestions.md).
- **Supporting model/docs note:** account-scoped entry and passbook editing reuse existing records and derived balances; no schema/IDB/sync/migration change accompanies the `v0.39.0` checkpoint (IDB v22, migrations through `022`).
- **Account-Scoped Quick Add & Passbook Editing (`v0.39.0`):** No IDB/schema/sync/migration change (IDB v22, migrations through `022`). Adds ephemeral account context to `QuickAddPrefill` with pure `src/lib/account-entry.ts` resolver mapping Outflow/Inflow/Refund/Transfer-out/Transfer-in onto canonical account slots; locked account hides its chip rail, shows read-only context label, transfer `Out of`/`Into` `aria-pressed` direction control + active-only counterparty rail, hides templates/Save-as-template while scoped, preserves archived guards/self-transfer rejection, clears on close/submit, and is passed by all four Accounts hub/detail Add/Pay shortcuts. Adds passbook Edit via optional `AccountPassbookTable.onEditTransaction` + `AccountDetailContent`-owned `EditTransactionModal` (desktop/mobile explicit Edit actions, accessible mobile card summary button with expanded details sibling, filtered `/transactions?account=<encoded>&month=all` deep links, archived-account edit allowed, in-session context-driven balance/reconciliation refresh without rewriting snapshots). See [account-ledger-entry-and-edit.md](account-ledger-entry-and-edit.md).
- **Hygiene (`v0.32.1`):** Reconciles [user-data-isolation.md](user-data-isolation.md#8-known-gaps) with the landed revision protocol/receipts and remaining gaps, truth-ups personal-cutover status in [expense-integration.md](expense-integration.md) and [deploy/README.md](../deploy/README.md) while preserving historical HS-09/synthetic staging evidence, and extends the design-audit seed fixture (`scripts/seed-design-audit.mjs`) with deterministic `payoutPlans` and `installmentBills` records for `/plan?tab=payout` and `/plan?tab=bills` states. No schema/IDB/sync/auth/runtime behavior change.


---

## 3. Data Model

### 3.1 IndexedDB Stores (18 total)

| Store | Key | Purpose |
|---|---|---|
| `transactions` | UUID | Income, expense, and transfer records |
| `accounts` | UUID | Named accounts with starting balance + sort order |
| `categories` | UUID | Categorized by type (income/expense/transaction) + sort order |
| `cashDenominations` | UUID | Per-account/per-date snapshots of cash on hand by denomination (`accountId`, v22; legacy null unresolved) |
| `payouts` | UUID | Legacy saved payout calculations |
| `payoutPlans` | UUID | Rolling multi-payout cashflow allocation plans (v18, revision-synced) |
| `installmentBills` | UUID | CC/BNPL installment bills linked to liability accounts (v18, revision-synced) |
| `transactionTemplates` | UUID | User-defined QuickAdd templates with optional schedule (v21, revision-synced) |
| `occurrenceResolutions` | UUID | Per-occurrence logged/skipped due-suggestion resolutions (v21, revision-synced) |
| `budgetTargets` | UUID | Per-category planned amounts (global default or per-month override) |
| `balanceSnapshots` | accountId | Per-account current balance snapshot (synced across devices) |
| `stocks` | UUID | Stock tickers tracked in portfolio |
| `stockTransactions` | UUID | Buy/sell transaction log |
| `dividends` | UUID | Dividend records (cash and stock) |
| `syncQueue` | auto-increment | Pending outbound sync entries (FIFO by monotonic counter) |
| `syncDeletions` | id | Recoverable snapshots of rows a pull purged (tombstone or stale generation) |
| `syncMeta` | `storeName:recordId` | Last observed server revision per record, used as the compare-and-set token |
| `datasetMarkers` | userId | Durable CSV replacement snapshot/state (`local` when cloud is disabled) |

**DB version:** 22 (current). Migrations v2→v22 handled in `idb.ts` upgrade callback (v17 backfills typed `Account` defaults and migrates legacy `expense` + `toAccount` rows to `transaction` with sync enqueue; v18 creates `payoutPlans` and `installmentBills`; v19 backfills Phase 3 `entryKind`/`feeAmount` defaults and unambiguous `categoryId` links on transactions and budget targets without flooding `syncQueue`; v20 backfills the boolean `archived` account flag without touching `updatedAt` or the sync queue; v21 creates `transactionTemplates` and `occurrenceResolutions` stores without mutating existing records or sync queue; v22 adds `cashDenominations.accountId` nullable legacy scope + compound `by-account-date` index on `['accountId','date']`, deterministically backfilling `'cash'` / single cash-type account incl. archived / null without mutating other fields or queue entries).

### 3.2 Transaction Record

| Field | Type | Notes |
|---|---|---|
| id | string (uuid) | |
| date | ISO date | |
| amount | number (decimal-safe) | |
| description | string | |
| type | `'income' \| 'expense' \| 'transaction'` | Renamed from legacy 'Transfer' |
| entryKind | `'standard' \| 'refund' \| 'reconciliation_adjustment'` | Default `'standard'` (v19 / migration `018`) |
| category | string | References income/expense/transfer list |
| categoryId | string \| null | UUID reference to `Category.id` (v19 / migration `018`) |
| fromAccount | string \| null | Account id; null for pure income & refunds |
| toAccount | string \| null | Account id; null for pure standard expenses |
| feeAmount | number | `>= 0`, default `0`; positive only on standard transfers (`type = 'transaction'`) |
| feeCategory | string \| null | Expense category label for transfer fee (e.g., `'Bank Fees'`) |
| feeCategoryId | string \| null | UUID reference to expense `Category.id` when `feeAmount > 0` |
| createdAt, updatedAt | number | Timestamps |

**Validation rules:**
- `entryKind = standard`:
  - `type = income` → `toAccount` required, `fromAccount` null, `feeAmount = 0`
  - `type = expense` → `fromAccount` required, `toAccount` null for new entries, `feeAmount = 0`
  - `type = transaction` → both `fromAccount` and `toAccount` required and distinct, `feeAmount >= 0`
- `entryKind = refund` → `type = expense`, `fromAccount` null, `toAccount` required, `feeAmount = 0` (contra-expense netting category spend without inflating income)
- `entryKind = reconciliation_adjustment` → `feeAmount = 0`, either (`type = income`, `toAccount` required, `fromAccount` null) or (`type = expense`, `fromAccount` required, `toAccount` null); excluded from monthly income, spending, and budgets

### 3.3 Account Record

| Field | Type | Notes |
|---|---|---|
| id | string | |
| name | string | |
| startingBalance | number | Signed asset-perspective (`< 0` = amount owed for liabilities) |
| sortOrder | integer | |
| accountClass | `'asset' \| 'liability'` | Default `'asset'` (v17 / migration `016`) |
| accountType | `'cash' \| 'bank' \| 'ewallet' \| 'savings' \| 'investment' \| 'receivable' \| 'custodial' \| 'other' \| 'credit_card' \| 'bnpl' \| 'loan'` | Default `'other'` for asset, `'credit_card'` for liability |
| includeInSpendableTotal | boolean | Forced `false` for liabilities & `custodial` |
| creditLimit | number \| null | Optional finite `> 0` limit (liabilities only) |
| statementDay | integer \| null | Optional `1–28` billing day (liabilities only) |
| paymentDueDay | integer \| null | Optional `1–28` due day (liabilities only) |
| rollupGroup | string \| null | Optional custom rollup label (`<= 64` chars) |
| archived | boolean | Required normalized boolean (`archived === true` only); raw/legacy records may omit it and normalize to `false`. Hides the account from new-entry pickers while history/balances/reports stay visible (v20 / migration `019`) |
| createdAt, updatedAt | number | |

### 3.4 Category Record

| Field | Type |
|---|---|
| id | string |
| name | string |
| type | `'income' \| 'expense' \| 'transaction'` |
| sortOrder | integer |
| createdAt, updatedAt | number |

### 3.5 CashDenomination Snapshot

| Field | Type | Notes |
|---|---|---|
| id | string | UUID |
| accountId | string \| null | Scoped cash account id (v22); null only for unresolved legacy rows; new writes require non-null `string` (`CashDenominationInput`) |
| date | ISO date | YYYY-MM-DD |
| denomination | number | bill/coin value |
| count | number | count |

Indexes: `date` and compound `by-account-date` on `['accountId','date']` (IDB v22). Legacy `accountId: null` rows remain in storage/backup/resync but are never indexed under or attributed to an account; scoped UI/picker/save/delete ignore them. Scoped plain-total saves clear only that account+date's rows. Backup import preserves explicit null/string scopes and applies safe single-cash fallback only when the field is missing; `ensureUuids()` remaps legacy `accountId`/queue payloads/marker snapshots; sync omits null/undefined `account_id`, excludes denom shape from balance-snapshot defaults, and adopts remote `account_id` onto unresolved unqueued local rows.

### 3.6 Payout Record

| Field | Type |
|---|---|
| id | string |
| date | ISO date |
| totalAmount | number |
| splitMode | `'amount' \| 'percentage'` |
| splits | `{ person: string, value: number }[]` |
| savingsSubSplit | `{ emergencyPct, wantsPct, investmentPct, motorPct }` |

### 3.7 BudgetTarget Record

| Field | Type | Notes |
|---|---|---|
| id | string (uuid) | |
| category | string | References an Expense category |
| month | string \| null | `"YYYY-MM"` or `null` for global default |
| amount | number | The "Planned" value |
| createdAt, updatedAt | number | |

**Lookup logic (category + month):**
1. Look for `category = cat AND month = targetMonth`
2. If not found, look for `category = cat AND month IS NULL`
3. If neither found, return 0

**Editor scope (v0.35.0; v0.35.1 DD-112/DD-113):** the shared `BudgetEditor` writes explicitly — `This month` saves a `month: "YYYY-MM"` override and `Monthly default` saves a `month: null` global target; only changed rows are written, new months without an override inherit the global default, and saving writes all dirty scopes in deterministic order (month then default) with a combined status. Partial failures keep the editor open with drafts, refresh persisted targets, and retry without double-writing persisted rows. Under `hideAmounts`, unfocused target inputs expose no raw value (empty value + `****` placeholder); focus reveals the draft and blur re-masks. See [budget-ux-improvements.md](budget-ux-improvements.md), [ux-quality-pass.md](ux-quality-pass.md) (DD-101/DD-103/DD-112/DD-113).

---

## 4. Supabase Schema

The 12 application data stores map 1:1 to Supabase Postgres tables; the local-only safety stores are `syncQueue`, `syncDeletions`, `syncMeta`, and `datasetMarkers`. The six CSV-managed tables carry `dataset_generation`; authenticated clients can read but not write them directly. Every remote table has `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` and `created_at TIMESTAMPTZ`; mutable tables add `updated_at TIMESTAMPTZ` (LWW trigger) and `deleted_at TIMESTAMPTZ` (soft-delete). RLS is per-user (`auth.uid() = user_id`), but the policy set differs:
- **Managed tables** (`accounts`, `categories`, `transactions`, `cash_denominations`, `payouts`, `budget_targets`): SELECT only. All INSERT/UPDATE/DELETE goes through the `apply_managed_write` and `replace_user_dataset` RPCs, and a trigger drops rows whose `dataset_generation` is not the current generation.
- **Remaining synced tables** (`payout_plans`, `installment_bills`, `stocks`, `stock_transactions`, `dividends`, `balance_snapshots`): gated on `auth.uid() = user_id`; `payout_plans` and `installment_bills` use `apply_revision_write`, while the others use SELECT/INSERT/UPDATE/DELETE.
- **`dataset_generations`**: SELECT only; the RPCs update it.

Dividend sync retains the legacy `date` and `amount` columns while also storing the expanded `ex_date`, `pay_date`, `qty`, `rate`, `fee`, and `dividend_yield` fields. Legacy rows are normalized to the v13 local shape during pull.

### LWW Trigger (all tables with updated_at)

```sql
CREATE OR REPLACE FUNCTION prevent_older_update()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.updated_at <= OLD.updated_at THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
```

1. `001_schema.sql` — tables, LWW trigger, initial RLS
2. `002_user_isolation.sql` — TRUNCATE, user_id column, per-user RLS
3. `003_add_sort_order.sql` — sort_order on accounts + categories
4. `004_stock_sync.sql` — stocks, stock transactions, and legacy dividends tables
5. `005_balance_snapshots.sql` — balance snapshots table
6. `006_dividend_expansion.sql` — expanded dividend columns and legacy backfill
7. `007_dataset_generation.sql` — dataset generation, read-only generation RLS, managed-write RPC, write fence, replacement RPC
8. `008_record_revisions.sql` — per-row revisions and LWW baseline
9. `009_revision_write_rpc.sql` — transactional revision write RPC
10. `010_expense_integration.sql` — private expense integration schema, credentials, receipts and dispatcher
11. `011_revoke_public_managed_writes.sql` — forward-only revocation of PUBLIC execution on the managed-write RPCs
12. `012_bind_revision_write_owner.sql` — forward-only owner binding for apply_revision_write creates and replay receipt identity; fails closed if 008/009 are absent
13. `013_revision_receipt_fingerprint.sql` — content fingerprint for revision receipts; exact replay only, legacy/changed requests become manual reconciliation
14. `014_integration_summary.sql` — scoped summary read action with one-statement snapshot, exact centavo handling and private helpers
15. `015_integration_ledger.sql` — scoped ledger history read action with keyset pagination, principal-bound cursors, generation checks and exact centavo validation
16. `016_typed_accounts_and_rollups.sql` — typed asset/liability/custodial account columns, CHECK constraints (including custodial spendable exclusion, finite positive credit limit, 64-char rollup group), backward-compatible `apply_managed_write` (preserving omitted columns on update) and `replace_user_dataset` updates, and re-enforced `REVOKE ALL FROM PUBLIC` / `GRANT EXECUTE TO authenticated` (reviewable local migration; **not** applied to frozen staging)
17. `017_payout_plans_and_installments.sql` — non-managed `payout_plans` and `installment_bills` tables with per-user RLS, CHECK constraints, revision/LWW triggers, hardened `apply_revision_write` (whitelist extension, monotonic `updated_at`, forced server-owned create fields, tombstone non-resurrection, native JSONB updates, SHA-256 fingerprint replay), and strict `authenticated`-only grants (reviewable local migration; **not** applied to frozen staging)
18. `018_phase3_ledger_semantics.sql` — Phase 3 `entry_kind`, `fee_amount`, `fee_category`, `category_id`, `fee_category_id` on `transactions` and `category_id` on `budget_targets`, strict consistency CHECKs, backward-compatible `apply_managed_write` & `replace_user_dataset`, and updated `expense_integration.summary_snapshot` & `dispatch` (refund netting, fee inclusion, adjustment exclusion, aligned `category_id` budget precedence, `category_id` create persistence, and `entry_kind`/`fee_amount`/`fee_category` ledger fields) with zero new writer privileges (reviewable local migration; **not** applied to frozen staging)
19. `019_account_archive_hide.sql` — adds `accounts.archived BOOLEAN NOT NULL DEFAULT false`, fails closed without 018 prerequisites, replaces `apply_managed_write` and `replace_user_dataset` from the 018 bodies so creates/updates/replacements persist `archived` and preserve omitted existing flags (explicit `false` unarchives), keeps signatures/ACL/SECURITY DEFINER/search_path/PostgREST notify identical, and changes no `expense_integration` function (reviewable local migration; **not** applied to frozen staging)
20. `020_lockdown_non_managed_writes.sql` — fail-closed prerequisite guard (008/009/013/017/019 markers), drops direct INSERT/UPDATE/DELETE policies on `stocks`, `stock_transactions`, `dividends`, `balance_snapshots`, `payout_plans`, `installment_bills`, revokes direct DML/TRUNCATE/REFERENCES/TRIGGER grants on those six tables and `sync_operation_receipts` while preserving `SELECT` for `authenticated` and `EXECUTE` on `apply_revision_write` for `authenticated` only, reloads PostgREST schema cache; deploy v0.33.0 client first, then apply (personal production operator-applied 2026-12-29; reviewable local migration, **not** applied to frozen staging)
21. `021_templates_and_occurrence_resolutions.sql` — creates `transaction_templates` and `occurrence_resolutions` with RLS/CHECK/revision/LWW triggers, extends `apply_revision_write` whitelist/defaults with fail-closed prerequisites (008/009/013/017/019/020), SELECT-only `authenticated` grants and RPC-only writes; apply `021` before deploying the `v0.34.0` client (backward-compatible with `v0.33.0`); reviewable local migration, **not** applied to frozen staging or personal production at this checkpoint
22. `022_cash_denomination_account_scope.sql` — adds nullable `cash_denominations.account_id` UUID FK to `accounts(id)` ON DELETE SET NULL plus `(user_id, account_id, date)` lookup index for non-deleted rows, backfills legacy rows only when the user has exactly one non-deleted cash-type account (ambiguous rows stay null; operator-reported 0 rows in live table), and replaces `apply_managed_write`/`replace_user_dataset` from the 019 bodies to persist `account_id` while preserving omitted keys (backward-compatible with old clients); fails closed without 019/021 prerequisites, revokes PUBLIC and explicit anon EXECUTE (hosted Supabase defaults), keeps signatures/ACL/SECURITY DEFINER/search_path/PostgREST notify identical for authenticated; **operator-reported applied live 2026-12-31** (user verification: column/index/FK/functions present, anon revoked, 0 rows in table; not independently verified from this environment); client adoption landed in v0.38.0
---

## 5. Sync Architecture (Outbox Pattern)

1. Every local CRUD **atomically** enqueues a sync entry inside the same IDB transaction
2. Monotonic counter (`syncSeqCounter`) ensures strict FIFO ordering
3. Background sync runs in 3 phases: Read → Network → Write
4. Auto-sync fires 2 seconds after every CRUD (debounced `requestSync()`)
5. Conflict resolution: Last-Writer-Wins by `updated_at` (LWW trigger on Supabase)
6. Soft-delete: "Delete" sets `deleted_at`, never hard-deletes from REST API
7. `resyncAll()` recovery: preserves existing queue entries and enqueues only records with no queued entry in dependency order
8. `ensureUuids()`: one-shot migration from legacy slug IDs to `crypto.randomUUID()`. One readwrite transaction deletes the old account/category keys, writes the new ones, and remaps transaction refs, balance snapshot `id`/`accountId`, cash-denomination `accountId`, queue identity/payload fields, and every replacement-marker snapshot; the versioned `uuid_migration_v2_done` flag is set only after commit, and the legacy `uuid_migration_done` key is ignored so a prior migration never suppresses this corrected run
9. `syncInFlight` guard prevents concurrent sync cycles
10. Durable `datasetMarkers` snapshot gates managed push/pull until `replace_user_dataset` applies it
11. Managed single-record writes use `apply_managed_write`; direct managed INSERT/UPDATE/DELETE policies are removed
12. Exact generation match is enforced by the server fence; `dataset_generations` is client read-only
13. Non-managed revision receipts bind to full request content; exact retries replay with a frozen expected revision, same-cycle writes chain the prior applied revision, colliding creates are acknowledged or explicitly resolved to an update (never a tombstone resurrection), resolved deletes may use the safe legacy soft-delete fallback when the RPC is absent while resolved updates become manual (including when no numeric revision exists), deleted-row deletes are satisfied and updates stay manual, legacy/changed requests block for manual reconciliation with an explicit verified-owner discard path, same-record follow-up edits wait in FIFO order when an earlier mutation blocks or fails, and the queue payload is retained
14. A newer remote generation reconciles the full managed snapshot with paginated reads; queued managed edits produce a visible conflict
15. A managed push fenced by `conflict` keeps its queue entry, stops the cycle, and records a conflict marker instead of retrying or pulling
16. Conflict resolution re-reads and validates the marker inside its snapshot transaction and derives the next generation there
17. A pending `local` marker is adopted under the authenticated user ID in one `datasetMarkers` transaction; an authenticated import deletes the obsolete local marker
18. On first open, `getDB()` shares one initialization promise and resolves it only after `datasetMarkers` hydrates the active generation; a failed open or hydration clears the promise so a later call retries without exposing a partially initialized singleton
19. A rejected auth lookup cannot retain the `syncInFlight` guard; the auth check and sync lifecycle share one `try/finally` cleanup path
20. An authenticated online PWA syncs when its document becomes visible; `sync-complete` carries `userId`, `TransactionProvider` refreshes matching local data, and pulls reject stale cache ownership before applying rows

---

## 6. Auth Lifecycle

- Supabase not configured → `state = 'disabled'`, app works fully offline
- Google OAuth is the primary sign-in method; magic link is fallback (invite-only, `shouldCreateUser: false`)
- Authenticated → `lastUserId` marker names the cache owner; only the owning account gets a verified scope
- Cache, outbox, and marker are retained across sign-out and account switches; no automatic wipe or reassignment
- Unmarked cache holding records → fails closed: hidden, not exported, never claimed by the signing-in account
- Sign-out → hides cached rows; queued work stays on disk and syncs only under the verified owner
- Route guard recognises only the exact `/login` and `/login/` public paths and renders nothing private while unauthenticated
- **App lock:** optional local PIN-based privacy lock (PBKDF2-hashed, stored in localStorage). When enabled + authenticated, a full-screen PIN overlay blocks app content until unlocked. Settings → App Lock for enable/disable/change.

### UX Flow

```
User opens app
  ├─ Supabase not configured? → No auth. App works as today.
  └─ Supabase configured?
       ├─ Has valid session? → App lock enabled?
       │    ├─ Yes → PIN screen
       │    └─ No → Dashboard
       └─ No session → /login page
            ├─ "Continue with Google" → OAuth redirect → return
            ├─ Enter email → "Send magic link" (invite-only)
            └─ Returning user with session → auto-redirect
```

Invite-only model — no sign-up form. Users invited via Supabase dashboard.

---

## 7. Routes / Screens

| Route | Purpose | Key Features |
|---|---|---|
| `/login`, `/login/` | Sign-in (Google OAuth + magic link) | Google primary, magic link fallback, invite-only, disabled when Supabase not configured; both exact path spellings are public to unauthenticated users |
| `/` | Summary / Dashboard | Decision-first Overview orchestrated by `MonthlySummaryCard`: Hero month nav + `This month` reset + single Net Cash Flow + Income/Expenses/Transfers/Saved metrics + optional prior-month context; shared `Monthly Budget` watchlist with health summary/alert-first ordering, summary exception line, aggregate current-month pacing line, budgetless setup prompt, unbudgeted `Set budget`, pacing, collapsed inactive defaults, and the shared `BudgetEditor` replacing the watchlist while editing (`This month`/`Monthly default` scopes, source badges, Copy last month, Use last month's spending); compact Accounts Snapshot (active owed liability rows include the compact DD-123 Pay action opening prefilled QuickAdd); Recent Transactions strip (wrapping/line-clamp secondary line); compact Balance Sheet; unified Expense-first Category/Account Breakdown. Empty Overview shows `No data yet`, existing guidance, `Open Settings`, and `GettingStartedChecklist` (DD-116). Global shell also shows the dismissible device-local install hint when eligible (DD-125). See [budget-ux-improvements.md](budget-ux-improvements.md), [retention-ux-pass.md](retention-ux-pass.md), [cash-scope-paycard-pwa.md](cash-scope-paycard-pwa.md), and [overview-redesign.md](overview-redesign.md) |
| `/plan` (`?tab=budgets\|payout\|bills`) | Plan Hub | Client-side tabs in `<Suspense>`: Budgets uses the same shared `Monthly Budget` watchlist (default category order, no health pills, two-column category rows at `lg+`, aggregate pacing line, budgetless setup prompt) and shared `BudgetEditor` replacing the watchlist while editing, synced to the selected month with `This month` reset; Payout rolling board (wrapped mobile cycle rail, plain empty copy + legacy link); Bills & CC installment tracker (compact mobile summary, ≥44px inline actions, account-link no-liability note). See [budget-ux-improvements.md](budget-ux-improvements.md), [retention-ux-pass.md](retention-ux-pass.md), [credit-debit-revamp.md](credit-debit-revamp.md). |
| `/transactions` | Transaction List | URL search-param filtering (type, month, account, category, text), date grouping toggle, pagination (50/page), edit modal, inline delete, and `Repeat` prefill in mobile menu/desktop actions (non-adjustment rows; today date; no write until Save); always-visible mobile month controls + `This month` reset. Query persistence is owned by the private `useTransactionFilterState` hook and follows the [transaction filter contract](transaction-filters.md). Mobile: card layout with wrapping headlines. Desktop: table layout |
| `/available-balance` | Cash Reconciliation | Per-account expected balance to user-selected date. **Current** field computable from sub-split amounts (toggle via layers icon). Cash defaults to plain total; per-account scoped opt-in/existing-snapshot denomination breakdown (₱1000→₱1) renders full-width below row/card with coherent `Save Breakdown`, carried plain total, independent pickers for multiple/archived cash accounts, and legacy null rows ignored (DD-124 retires DD-121 single-cash guard). Difference column shows `current - expected`. Not read-only: valid balances persist snapshots, pristine unentered rows stay neutral, and an explicit **Post Adjustment** creates a signed reconciliation adjustment excluded from income, spending, budgets, and bot summary. `<lg` reconcile rows open an accessible sheet on selection; desktop side-by-side |
| `/accounts`, `/accounts/detail/?id=` | Accounts hub & account passbook detail | Monthly account cards + Reconcile/Stocks tabs; account-scoped `+ Add`/`Add Entry`/Pay shortcuts via ephemeral `accountContext`; passbook statement with explicit Edit (shared `EditTransactionModal`), filtered Ledger deep link, Reconcile drawer, archived-account disabled new-entry CTAs with edit/history retained. See [account-ledger-entry-and-edit.md](account-ledger-entry-and-edit.md) |
| `/payout` | Payout Calculator | Standalone calc (no ledger writes). Percentage/flat-amount mode. Savings sub-split. Validated saves are atomic, guarded against concurrent submissions, and expose pending/success/failure state. |
| `/settings` | Settings | URL-synced sections (`?section=accounts|categories|templates|stocks|preferences|data|applock`): Accounts CRUD + reorder + archive/hide (mobile names wrap), Categories CRUD + reorder (mobile hub label `Categories`), Templates CRUD + reorder (desktop single-line action column), Stock Ticker management, Preferences (Appearance, Passbook headers) & Cloud Sync controls, Data Tools (Backup & Restore JSON export/import, CSV export, CSV import from Google Sheets with preview, Missing Account Review), App Lock (PIN), Sign-out. Navigation uses decorative SVG icons, not emoji. No Tab Visibility toggle. |

### Responsive Layout

- **Mobile (<768px):** Single column, fixed bottom tab bar (5 tabs + center `[+]` Quick Add FAB, z-20, safe-area-inset), card layouts for Settings, unified `QuickAddSheet` drawer; Overview stacks Hero → Due & Payday (conditional) → Monthly Budget/editor → Cash Flow Trend → Recent Transactions → Balance Sheet → Accounts Snapshot → unified Breakdown per [overview-redesign.md](overview-redesign.md) and [budget-ux-improvements.md](budget-ux-improvements.md). The `BudgetEditor` keeps its action footer sticky above the bottom nav/safe-area inset.
- **Tablet (md: 768px+):** Light adjustments (side-by-side fields)
- **Desktop (lg: 1024px+):** Multi-column grids inside the unified `max-w-6xl mx-auto` container; Overview uses Hero full width, top pair Monthly Budget/editor left + Cash Flow Trend / Recent + Balance Sheet right, full-width Accounts Snapshot and Breakdown below while preserving mobile DOM order per [overview-trend-charts.md](overview-trend-charts.md); `/plan?tab=budgets` uses the opt-in wide two-column category-row grid for the watchlist/editor at `lg+`.

---

## 8. CSV Import

### Input Format

```
Date,Amount,Description,Type,Category,From Account,To Account
```

- Date: `M/D/YYYY` (US format, auto-detected EU if day > 12) or ISO `YYYY-MM-DD`
- Amount: `₱1,234.56` or plain number (centavo-quantized; signed/zero allowed on `Carry over` rows, strictly positive centavos on regular rows)
- Type: `Income`, `Expense`, `Transfer` (for transaction-type rows)

### Mapping Logic

- **Carry Over rows** → account starting balances (earliest carry-over per account only when no regular transaction precedes its date, preventing double-counting mid-year transfer-funded accounts)
- **Regular rows** → transactions (type mapped from CSV Type column)
- **Account creation** from unique names; an unambiguous normalized-name match on both sides retains the existing ID, otherwise a new UUID is generated. Transaction references are remapped
- **Category creation** with auto-detected type from CSV Type values
- **Failure reporting** shows the caught error name and message

### Replacement Contract

- Six managed stores, the durable marker snapshot, managed queue cleanup, and obsolete local-marker removal commit in one IndexedDB transaction
- One transactional RPC applies the snapshot, soft-deletes missing rows, and never touches `balance_snapshots` or hard-deletes accounts
- Status distinguishes local pending, cloud applied, failed, and conflicted replacement
- A managed push fenced by `conflict` preserves its queue entry and local rows in a conflict marker instead of retry-dropping or pulling
- An older-generation queue entry is a post-snapshot edit from a tab with a stale in-memory generation, so it also becomes a conflict marker instead of being dropped
- Writes wait until the persisted generation is loaded. The first `getDB()` call shares one initialization promise across all callers and resolves only after marker hydration, so a queue entry started during that open carries the persisted generation rather than `0`
- Reconciliation and replacement RPC outcomes commit only while the durable marker identity is unchanged; a concurrent import always wins
- Re-importing the same CSV converges to one latest snapshot; retrying the same snapshot is idempotent
- Missing references stay inspectable with exact IDs; repair requires an explicit target account and deletes nothing

---

### 9.1 Auto-Backup

- On app load, `saveAutoBackup()` exports all data to `localStorage` under keys `auto-backup-data` / `auto-backup-time`
- Throttled to once per 24 hours — subsequent loads within the window are no-ops
- `getAutoBackup()` reads + validates the stored backup
- Settings → Backup & Restore shows "Last auto-backup: X ago" and a "Restore from auto-backup" button
- Restore uses existing `importAllData()` followed by page reload
- All errors caught silently — full localStorage or corrupt data won't break the app

## 9. Backup / Restore

- **JSON export** — all 18 stores (14 financial/planning + 4 safety stores) as single portable file
- **CSV export** — transactions only, for spreadsheet analysis
- **JSON import** — full restore from previously exported file (clear-and-replace)
- **CSV import** — from Google Sheets format (see §8)

---

## 10. Test Structure

### CI Pipeline (GitHub Actions)

`.github/workflows/ci.yml` — runs on push/PR to `main`:
- `npm ci` → `lint` → `tsc --noEmit` → `jest` → `build`
- E2E (Playwright) not included — requires browser deps, run locally

### Unit Tests (Jest)

| File | Focus |
|---|---|
| `server/staging/database.test.ts` | Staging query-override, CA-pin, project-reference, IPv6/alias and DNS resolution checks |
| `server/staging/database.integration.test.ts` | Live writer-boundary checks on disposable verified-TLS PostgreSQL, including superuser and column-granted refusal |
| `server/staging/drill.integration.test.ts` | Local TLS source snapshot dump, data-only restore into a new socket-only local cluster, count comparison, write-capable-source refusal and artifact permissions |
| `server/staging/non-superuser.integration.test.ts` | Non-superuser CREATEROLE migration creator membership and real writer startup |
| `src/lib/aggregations.test.ts` | Account balance computation, income/expense breakdowns, and duplicate current category-name planned totals |
| `src/lib/idb.test.ts` | IDB CRUD operations, sync queue, migrations, atomic local-delete archive for all 11 delete APIs, recovery/dismiss/restore guards, resyncAll 14-store coverage, template CRUD/reorder/category rename propagation, confirmed-due atomicity, and budget-target precedence (categoryId-linked over legacy, latest updatedAt, winning-row set updates) |
| `src/lib/idb-upgrade-v22.test.ts`, `src/lib/idb-cash-scope.test.ts` | Fresh v0→v22 indexes, v21→v22 deterministic cash backfill (`cash`/single/archived/multi-null) with rows/queue untouched, account-scoped CRUD/delete and legacy-null preservation |
| `src/lib/sync-hardening.test.ts` | No direct DML fallback, upgrade blocks (PGRST202/42501/403/missing revision), missing-revision state machine, delete snapshot cleanup, last_sync_time gating, payload defaults, summaries/issues/comparison/per-item helpers, pullStore boolean |
| `src/components/settings/CloudSyncSection.test.tsx` | Unified states/copy, itemized cards, comparison/masking, per-item & bulk ConfirmDialogs, scope re-check, focus restore, archive recovery, Re-sync All copy, ARIA live region |
| `src/components/layout/__tests__/GlobalErrorBanner.test.tsx` | max-w-6xl/touch dismiss/focus ring/aria-hidden, dataset & upgrade global alerts |
| `e2e/sync-ux-hardening.spec.ts` | Deterministic `seedSyncScenario` acceptance for local-only + 9 authenticated states across viewports/themes/reduced motion, overflow/touch/contrast/masking/focus/ARIA/network assertions |
| `src/lib/idb-upgrade-v20.test.ts` | v19→v20 archived account backfill (missing/malformed false, true preserved, timestamps and sync queue untouched) |
| `src/lib/idb-import.test.ts` | Atomic replacement, marker snapshot, obsolete local-marker removal, re-import convergence, failure rollback, explicit relinking |
| `src/lib/idb-first-open-generation.test.ts` | First-open hydration barrier: a queue entry started during initialization carries the persisted generation |
| `src/lib/idb-import-uuid-snapshot.test.ts` | UUID migration after an import: no duplicate account, local references and balance snapshot follow, cash-denomination `accountId`/queue payloads/marker snapshots remapped, every persisted marker snapshot remapped, a preexisting `uuid_migration_done` key does not suppress the correctly versioned rerun, and a failed migration leaves `uuid_migration_v2_done` unset |
| `src/lib/dataset-replacement.test.ts` | Account identity, ID retention, generation sequencing |
| `src/lib/account-types.test.ts` | Account metadata normalization, archived boolean coercion, picker filtering/labels/active-ID resolution |
| `src/lib/orphans.test.ts` | Missing-account grouping, safe labels, reference-only relinking |
| `src/lib/sync.test.ts` | Replacement retry/idempotency, auth-rejection lock recovery, user-tagged completion events, stale cache-owner pull rejection, managed-write RPC, generation gate, fenced-push conflict retention, cash-denomination account_id null-omit/non-null roundtrip/pull adoption |
| `src/lib/outbox-safety.test.ts` | Owner stamping and adoption, foreign-owner blocking, pause/retry, read-back acknowledgement, baseline compare-and-set, tombstone archive, queued-row pull protection, and nondestructive resync |
| `src/lib/csv-import.test.ts` | CSV parsing, date detection, amount parsing, carry-over logic |
| `src/lib/reconciliation.test.ts` | Expected balance computation |
| `src/lib/trends.test.ts` | Trailing 6-month Overview trend series: year rollover, refund/fee/adjustment cash-flow vs net-worth semantics, liabilities/archived inclusion, empty finite data |
| `src/components/summary/CashFlowTrendChart.test.tsx` | Chart labels/values/selection/Net pill, hideAmounts masking + flat neutral bars, zero dataset no NaN |
| `src/components/summary/BalanceSheetSummary.test.tsx` | Net Worth sparkline positive/negative/flat color, all-equal center line, hideAmounts flat baseline, sr-only table, absent prop |
| `src/hooks/useTransactions.test.ts` | Transaction add/delete through the hook |
| `src/lib/holdings.test.ts` | Share cost basis, realized/unrealized gains, dividend totals, and aggregates |
| `src/lib/stock-prices.test.ts` | Price response parsing, HTTP/network failures, and ticker normalization |
| `src/lib/utils.test.ts` | Category breakdown aggregation, percentages, and ordering |
| `src/lib/dividends.test.ts` | Legacy/expanded dividend sync compatibility |
| `src/components/summary/PortfolioSummaryCard.test.tsx` | Portfolio summary rerender behavior, empty-state handling, shared money sign formatting, and hideAmounts masking |
| `src/components/common/__tests__/Input.test.tsx` | Shared `Input`/`MaskedInput`/`useMaskUntilFocus` masked mode: unfocused empty/`****`/no raw in DOM, focus reveal, blur re-mask, hide-toggle clears reveal, disabled/readonly masking, preserved labels/aria/type/step/inputMode, raw state |
| `src/components/summary/BudgetEditor.test.tsx` | Shared editor (DD-115 shared `Input` masking): heading/scope controls/source badges/input attributes, separate drafts per scope, both-dirty-scope deterministic saves with combined parent status coverage, partial-failure draft retention/retry without double-write, cross-scope validation before writes, Copy-last-month differing-only dirty tracking + pristine resync, blank/zero semantics, hidden unfocused input masking/focus reveal/blur re-mask, summary/delta masking, Set budget input focus, heading focus ring, sticky footer offset/wide layout, Cancel |
| `src/components/summary/MonthlySummaryCard.test.tsx`, `src/components/summary/AccountsSnapshot.test.tsx` | Overview + budget UX coverage (plus DD-123 Pay action visibility/prefill): Monthly Budget summary (`Planned`/`Spent`/`Left` or `Over`, neutral exception variants, masking), simplified rows/real over-budget ARIA/`At limit`/`Near limit`, unbudgeted Set budget, inactive collapse, health/ordering/Plan defaults/no-ellipsis/focus ring/no inactive opacity, shared BudgetEditor placement/focus/cancel-save, `This month`/`Monthly default`/both-dirty-scope combined saves, partial-failure refresh + no-double-write retry, extra-category-only editor open + no-Edit-without-rows guard, Set budget focus, pacing current-month/hideAmounts, v0.32.0 design-review follow-ups (mixed-credit color guard, non-breaking overpaid Credit `<wbr>` badge, all-width KPI cards, Hero metrics/previous-month context, locked DOM order (Hero → Due → Budget → Trend → Recent → Balance → Accounts → Breakdown), desktop left/right pairing + full-width Accounts/Breakdown, mirrored loading skeleton, AccountsSnapshot values/liabilities/archived/rollup/TOTAL/orphan/hidden amounts, BalanceSheetSummary, unified Breakdown, non-truncating Recent date, migration/empty/loading contracts) |
| `src/context/AuthContext.test.tsx` | Auth lifecycle, identity generations, sign-out recovery, PIN remount, and filter mirror gates |
| `src/context/TransactionContext.test.tsx` | Startup read barrier, cached-identity verification, stale read/error/loading fences, sync lifecycle, and DD-114 device-local `hideAmounts` persistence (default/toggle/remount/corrupt/storage-throw/device-local key) |
| `src/lib/transaction-filters.test.ts` | Persistable filter allowlist and query canonicalization |
| `src/app/available-balance/page.liability.test.tsx`, `page.scope.test.tsx` | Pristine neutral/no Post Adjustment/zero writes, explicit 0 reveals diff/Post Adjustment, draft edges/clearing unsaved neutral/saved empty draft, saved hydration, scope-switch draft reset |
| `src/app/accounts/page.test.tsx` | Accounts KPI nowrap/single-column-under-360/mixed-credit guard, Credit Owed green-only-when-no-debt, reconcile list pristine neutral/liability positive expected+current/saved hydration, reconcile date touch sizing, roving keyboard tabs/URL sync |
| `src/components/accounts/__tests__/ReconcileDrawer.test.tsx` | Liability signs, pristine neutral/no Post Adjustment/zero writes, draft/explicit-0/clear behavior, saved snapshot clear without 0 write |
| `src/components/plan/PayoutPlanEditorModal.test.tsx`, `InstallmentBillModal.test.tsx` | Bounded 90dvh flex shell + scroll body + sticky footer, field `min-h-11 lg:min-h-9` touch sizing, DD-115 masked monetary inputs with non-monetary fields visible and raw drafts saved |
| `src/components/summary/GettingStartedChecklist.test.tsx`, `src/components/available-balance/CashDenominationInput.test.tsx`, `src/hooks/__tests__/useMonthRollover.test.tsx`, `src/lib/install-prompt.test.ts`, `src/components/layout/__tests__/InstallHint.test.tsx`, `src/components/layout/__tests__/ServiceWorkerRegistration.test.tsx` | Empty-Overview checklist + QuickAdd CTA; per-account cash breakdown fallback/explicit save/load/isolation/reset (v0.38.0); month rollover; install hint helpers/component (standalone/dismiss/prompt/fallback/SSR) and prod-only service worker URL/helper (v0.38.0) |
| `src/components/forms/TransactionFormFields.test.ts` | v0.38.2 DD-126: `validateTransactionFormWithField` exact message→field mapping for amount/date/category/from/to/refund/both/same/fee, valid/reconciliation null cases, and `validateTransactionForm` string API compatibility |
| `src/components/summary/TransactionList.test.tsx` | Add dialog toggle render isolation; mobile/tablet all-width KPI StatCards (`grid-cols-2 lg:grid-cols-4`); StrictMode restore/settlement; empty-URL/stale-router settlement; stale-router and view-only URL projection; consecutive filter updates and stale-page normalization; auth-gated persistence, identity-switch provenance, and server-rendered hydration restore |
| `src/components/forms/DividendForm.test.tsx`, `StockTransactionForm.test.tsx` | Dividend/stock form fields, validation, computed amounts, loading state, and DD-115 mask-until-focus monetary inputs with raw save payloads |
| `src/components/stocks/DividendLog.test.tsx` | Dividend table, legacy amounts, yields, hideAmounts masking, and edit/delete actions |
| `src/components/stocks/HoldingsTable.test.tsx`, `TransactionLog.test.tsx` | Stock/fund display formatting, negative sign placement, hideAmounts masking, and editable transaction inputs |
| `src/components/stocks/__tests__/ManageTickers.test.tsx` | Ticker CRUD/delete confirm/reorder, hideAmounts display-price masking; v0.32.0 zero mount/offline fetch, lazy Add+ticker focus online fetch, AbortController cancel/unmount cleanup |
| `src/app/plan/page.test.tsx` | Plan roving keyboard tabs + URL sync, both-dirty-scope combined save, partial-failure refresh/retry without double-write |

### E2E Tests (Playwright)

| File | Focus |
|---|---|
| `e2e/cash-account-scope.spec.ts` | v0.38.0 DD-124: two cash accounts independent same-date breakdowns/plain clear/reload persistence, legacy null ignore, archived cash scope, 320/390/1280 overflow, Light/Twilight, hidden-amount masking |
| `e2e/overview-pay-card.spec.ts` | v0.38.0 DD-123: Overview Pay action visible only active owed liabilities (hidden asset/archived/overpaid/orphan/rollup/TOTAL), accessible labels/visible Pay Card/BNPL/Loan, QuickAdd prefill/no write until Save/Cancel, From!=To, save flow, mobile 44px/320/390 overflow, locked Overview order |
| `e2e/offline-app-shell.spec.ts` | v0.38.0 DD-125 (prod static config): `out/sw.js` versioned cache/precache manifest, offline reload + route navigation with IndexedDB data, no cross-origin/API/RSC caching or failed static assets, install hint visibility/dismissal/44px/no-overflow/standalone suppression |
| `e2e/retention-ux-pass.spec.ts` | v0.37.0 retention UX pass R1–R10 (R8 updated v0.38.0 for independent multi-cash toggles): empty Overview checklist + QuickAdd setup notice/validation, aggregate pacing + masking + exception omission, budgetless prompt + Use last month's spending draft-only save, This month resets + mobile Ledger controls, scoped QuickAdd sticky persistence without sensitive fields, Ledger Repeat prefill/no write, liability bill Review & Log neutral guidance from Overview and Bills, cash plain default/opt-in full-width denomination carry+save/multi-cash guard/320 overflow, mobile reconcile sheet + desktop side-by-side, wrapping identities/desktop template action row/≥44px installment actions/wrapped payout cycle rail/broken template chip/compact bills summary |
| `e2e/quick-add-summary.spec.ts` | Unified `QuickAddSheet` → Overview Hero metric (`overview-metric-*`) and compact accounts snapshot sync (desktop `+ Add` & mobile `[+]` FAB), Overview `RecentTransactionsStrip` Phase 3 Refund rendering, sheet accessibility/dismissal, mobile accounts snapshot with all four values/zero overflow, empty-state setup guidance, and v0.32.0 390×844 sticky Save visible without scrolling body + Escape focus restore |
| `e2e/quick-add-ux-pass.spec.ts` | v0.38.2 DD-126: desktop 1280×900 expanded keypad/Amount focus/valid `aria-controls`/neutral `Done`/primary Save/Done focus on Keypad toggle; 390×844 & 320×640 compact first-paint hierarchy + collapsed keypad + open-keypad scroll/unclipped + ≥44px targets + Amount focus collapsing open keypad + zero overflow; broken-template chip no scroll-body horizontal overflow at 320/390/1280; hideAmounts Repeat prefill masked + keypad/native active edit reveal/prefix/preview/remask (Done/Hide pad/outside pointer+Date/Note/template/close) + template/fee masking + compact template prefill Keypad→Done zero-interaction remask & focus; validation field targeting (amount/date/category/from/to/refund/fee/both/same + 320 scroll + setup fallback) with `quick-add-error` ARIA; neutral guidance no focus steal; Light/Twilight contrast/overflow at 320/390/1280 |
| `e2e/quick-add-polish-pass.spec.ts` | v0.39.0 DD-127–DD-130: QuickAdd/Templates `Expense`/`Income`/`Transfer` labels + Save CTAs with account metrics still `Inflow`/`Outflow`; 12-template picker selection/close/clear/reset/status/focus (fixed vs variable, desktop vs compact/coarse panel focus), manual toggle-off, Escape picker-first/second, masked chip/picker `title` equals `aria-label` with no raw amount leak and single-line truncation classes; 12-account/12-category search rail trigger/ARIA/filter/no-match/archived exclusion/select+selected-chip focus/toggle/Escape/one-open/type reset/validation ignoring Search trigger; 4/2 geometry unchanged first-paint; empty setup 320/390 link ≥44×44, ≥8px gap, atomic rows, copy/hrefs, no overflow, sticky Save, validation notice fallback; 320/390/1280 Light/Twilight contrast/overflow/console-clean matrix |
| `e2e/overview-redesign.spec.ts` | v0.32.0 layout + follow-up trend month buttons ≥44px at 320px + overpaid Credit amount unbroken; Overview locked order (Hero → Budget/editor → Trend → Recent → Balance → Accounts → Breakdown) + desktop left Budget+Trend / right Recent+Balance with full-width Accounts/Breakdown below, mobile order bounding boxes, trend chart presence/masking, named unified Expense-first Breakdown, Monthly Budget health/order + summary exception line + real over-budget ARIA, AccountsSnapshot all values/archived/44px link/zero overflow 320/390, nowrap balance figures, previous-month context + hide amounts |
| `e2e/budget-ux.spec.ts` | v0.35.0/v0.35.1 shared BudgetEditor parity on `/` and `/plan?tab=budgets`: explicit scopes/source badges/Copy last month (year boundary, draft-only)/both-dirty-scope saves/`Monthly default` global write + new-month inheritance; summary clarity/exception neutral Left, simplified rows/ARIA/`At limit`/`Near limit`, unbudgeted Set budget focus/restore, pacing + hideAmounts masking, inactive collapse default on both routes, Plan default order/no pills, visible heading focus ring, helper/first-input readable on open, bottom-aligned last input + page-max-scroll footer clearance, compact sticky footer above BottomNav, two-column Plan `lg+` rows, and zero overflow/ellipsis/mid-number wrap at 320/390/768/1280 |
| `e2e/ux-decisions-pass.spec.ts` | v0.36.0 DD-114/DD-115: `hideAmounts` reload/route/month persistence + corrupt fallback at 320, and mask-until-focus across Settings accounts, QuickAdd amount+fee, Edit modal, Reconcile, Available Balance current/sub-split, Installment total/monthly, Stock transaction, legacy `/payout` total/amount row, non-monetary visibility, raw save persistence, and 320/390 Light/Twilight overflow |
| `e2e/ux-quality-pass-2.spec.ts` | v0.35.2 residual masking (`/payout`, installment/stocks previews, QuickAdd keypad/fee preview, Edit fee preview, CSV amount-only errors + account-name preview; R1/R2 updated in v0.36.0 for DD-115 mask-until-focus), focus restoration (Ledger menu, Available Balance/Reconcile/Installment inline confirms, + Add Ticker), ARIA IDREF validity across tabs/menus/expanders, mobile passbook toggle semantics, >100% utilization ARIA + reconcile selected state, touch/labels, reconcile/Overview/Snapshot nowrap + zero overflow 320–1280 |
| `e2e/ux-quality-pass.spec.ts` | v0.35.1 hideAmounts masking across Settings accounts/orphan review/CSV preview, Portfolio/Stocks displays + Copy Summary clipboard with usable edit inputs, Payout deficit copy, BudgetEditor unfocused inputs/focus reveal/re-mask/save; Plan/Accounts/Payout roving keyboard tabs; Ledger account-link ≥44px targets + spacing + compact desktop; Twilight Overdue badge computed AA contrast on bills and payout headers |
| `e2e/cursor-affordance.spec.ts` | App-wide Tailwind v4 `@layer base` cursor policy (`pointer`, `not-allowed`, `text`, `default`) and clickable vs static row affordances across desktop and mobile |
| `e2e/settings-delete-blocked.spec.ts` | Delete-blocked-if-in-use |
| `e2e/payout-calculator.spec.ts` | Payout calculator flows + v0.32.0 responsive row name width ≥180px at 390/320 and zero overflow |
| `e2e/budget-target-persistence.spec.ts` | Shared BudgetEditor pilot: heading focus, `This month` default scope, watchlist replacement, changed-row save/status/focus restore, reload persistence |
| `e2e/transaction-filter-persistence.spec.ts` | Filter selection, direct-URL selection/clearing, tab restore, and full-load/reload restore against dev and the static export |
| `e2e/settings-orphan-review-deeplink.spec.ts` | Orphan-review deep link hydration and scroll |
| `e2e/settings-manual-blocked.spec.ts` | Manual-blocked sync review, verified discard confirmation, revision-block preservation, Header badge, and login brand/CTA hierarchy (`playwright.manual-blocked.config.ts`) |
| `e2e/accessibility-revamp.spec.ts` | Dialog focus trap/scroll lock/restore, desktop Settings sidebar + mobile URL/Back behavior, mobile ARIA action menu, `ConfirmDialog` flow, typed Cash Wallet + liability canonical snapshots, skip link/table/passbook semantics, 320px Stocks tabs/overflow, PNG icons/manifest/color-scheme, empty-state/plain-copy checks |
| `e2e/stocks-price-refresh.spec.ts` | Price refresh persistence/unmount fence + v0.32.0 zero Phisix requests on mount, single empty state, non-wrapping `+ Add Ticker` at 390 |
| `e2e/account-archive-hide.spec.ts` | Archive from Settings → badge/QuickAdd hide/history stays visible/unarchive restores; archived entry shortcuts disabled and existing transaction edit preserves only referenced `(Archived)` options (also in static-export suite) |

`e2e/fixtures.ts` seeds through the running app: `seedIndexedDB` opens `/`, waits for the empty state so IndexedDB initializes at the current version, then writes fixtures without pinning an older version.

Recorded validation metrics: [`state.yaml` metrics](./state.yaml).

---

## 11. Spec Status

### Completed (all done)

| Spec | Status |
|---|---|
| Phase 1 Budget Tracker | ✅ All 9 tasks |
| Responsive Layout Pass | ✅ Multi-column grids on all 4 routes |
| Local-First Sync (Supabase) | ✅ Outbox pattern, LWW, per-user isolation |
| Budget Target Persistence | ✅ Hybrid global defaults + per-month overrides |
| Transaction Editing | ✅ Edit modal with shared TransactionFormFields |
| Transactions Add Isolation | ✅ See [Transaction Editing §2.4](./transaction-editing.md#24-add-entry-point) for the render contract and performance evidence |
| E2E Testing (Playwright) | ✅ See [`e2e/`](../e2e/) for coverage, [`playwright.config.ts`](../playwright.config.ts) for projects, and [`playwright.prod.config.ts`](../playwright.prod.config.ts) for the static-export filter run |
| Magic-Link Auth | ✅ Invite-only, useEffect-based route guard |
| Transaction Filter Persistence | ✅ See [feature contract](transaction-filters.md) |
| User Data Isolation | ✅ user_id on all tables, RLS, retained cache hidden across identity changes, owner-stamped outbox, non-managed revision protocol; remaining gaps in [user-data-isolation.md](user-data-isolation.md#8-known-gaps) |
| Backup & Restore | ✅ JSON export/import, CSV export/import |
| CSV Import | ✅ Google Sheets format, carry-over→starting balance, retained account IDs |
| Dataset Replacement Sync | ✅ Durable marker, generation fence, managed-write RPC, idempotent replacement |
| Missing Account Review | ✅ Exact missing IDs, explicit relinking, no guessing/deletion; `#orphan-review` deep link hydrates after mount and scrolls to the review |
| Codebase Audit | ✅ 21 findings resolved |
| Empty State / Onboarding | ✅ Accurate manual setup guidance plus `Open Settings` on Dashboard, Transactions, and Available Balance. See [UI accessibility and onboarding](ui-accessibility-onboarding.md) |
| UI Accessibility & Onboarding | ✅ Inert closed Quick Add, AA secondary text in both themes (including Settings empty accounts and no-categories messages, Input-owned peso and percent adornments in Quick Add, Settings, and Payout, the Stocks empty-state message in both themes, and the Payout selected mode and warning text), SVG Settings nav icons, hierarchical payout heading. See [feature contract](ui-accessibility-onboarding.md) |
| UI/UX & Accessibility Revamp | ✅ Design Checker audit closed (B1–B3, H1–H9, M1–M5, L1) at `v0.29.0`: shared dialog focus trap/scroll lock + `ConfirmDialog`, Settings/Stocks URL sections, AA tokens/`color-scheme`/reduced motion, PNG icons/manifest, skip link/tables/menus/keyboard reorder, neutral liability + canonical snapshot mapping, 320px overflow and 44px targets. See [revamp spec](ui-ux-accessibility-revamp.md) |
| Hide Archived Accounts from Pickers | ✅ Done locally at `v0.30.0`: IDB v20, optional raw/required normalized `archived` boolean, active-only pickers, per-reference `(Archived)` edit preservation, QuickAdd sanitization, shortcut guards, Settings checkbox/badge, backup/CSV/sync preservation, reviewable migration `019` (unapplied to staging), E2E + disposable SQL tests. See [archive spec](account-archive-hide.md) |
| Sync & Conflict Hardening | ✅ Done locally at `v0.33.0`: no direct DML fallback, missing-revision/upgrade state machine, local delete archive/restore, honest last_sync_time, 14-store resyncAll, Unified Cloud Sync UX, migration `020` lockdown (personal applied 2026-12-29; unapplied to staging), deterministic E2E fixtures. See [sync-conflict-hardening.md](sync-conflict-hardening.md) |
| Budget UX Improvements | ✅ Done locally at `v0.35.0` (IDB v21 unchanged; no migration/sync/writer change): shared `BudgetEditor` on Overview + `/plan?tab=budgets` with explicit `This month`/`Monthly default` scopes, separate drafts, source badges, draft-only `Copy last month`, validation, totals/changes, focus management, sticky mobile footer; `Monthly Budget` watchlist summary/exception/neutral Left, simplified rows + real over-budget ARIA, unbudgeted `Set budget`, current-month pacing, inactive collapsed on both routes, wide Plan layout; `DESIGN_DECISIONS.md` governance register + seed/spec/E2E/docs updates. See [budget-ux-improvements.md](budget-ux-improvements.md) |
| Cash Scope, Overview Pay Action & PWA Offline Pass | ✅ Done at `v0.38.0`; deployment/build patch `v0.38.1` (IDB v22; migration 022 unchanged/operator-reported live applied 2026-12-31): per-account cash denomination scope UI/sync/backup/ensureUuids + schema probe (DD-124 retires DD-121 single-cash guard), narrow Overview liability Pay action with shared prefill (DD-123), device-local install hint + build-generated versioned offline app-shell SW (DD-125; push declined); new `e2e/cash-account-scope.spec.ts`, `e2e/overview-pay-card.spec.ts`, `e2e/offline-app-shell.spec.ts`; docs/version `0.38.0`/`0.38.1`. See [cash-scope-paycard-pwa.md](cash-scope-paycard-pwa.md) |
| QuickAdd UX Pass | ✅ Done locally at `v0.38.2` (IDB v22 unchanged; no schema/migration/sync/writer/API/dependency change): active-editing hideAmounts reveal/prefix/remask + any-hideAmounts open heading focus; compact `<md` keypad-collapsed default, heading focus, keyboard mutual exclusion, keypad scroll-into-view, compact spacing at 390×844/320×640 (default open without due banner/setup notice); structured validation targeting + `quick-add-error` ARIA/focus/scroll + visible focus rings; keypad toggle `aria-controls` + neutral `Done` + Done-focus toggle; outside pointer/focus remask; broken-template overflow containment; post-review fixes included; new `TransactionFormFields.test.ts` + expanded unit tests + `e2e/quick-add-ux-pass.spec.ts`; DD-126 + docs/version `0.38.2`. See [quick-add-ux-pass.md](quick-add-ux-pass.md) |
| QuickAdd Deferred Polish Pass | ✅ Done locally at `v0.39.0` (IDB v22 unchanged; no schema/migration/sync/writer/API/dependency change): shared `Expense`/`Income`/`Transfer` entry labels + `Save Expense`/`Save Income`/`Save Transfer` and Settings Templates labels/Refund (account metrics remain `Inflow`/`Outflow`); template picker close/clear/reset/status/focus/Escape hierarchy + compact panel focus; single-line chips with masked `title` matching `aria-label`; searchable From/To/Category rails at ≥7 options with inline panel/ARIA/one-open/Escape/focus/validation rules and unchanged ≤6 geometry; setup-notice atomic ≥44px link rows with ≥8px gaps; new `e2e/quick-add-polish-pass.spec.ts` + unit updates; DD-127–DD-130 + docs/version `0.39.0`. See [quick-add-polish-pass.md](quick-add-polish-pass.md) |
| Retention & Discoverability UX Pass | ✅ Done locally at `v0.37.0` (IDB v21 unchanged; no schema/migration/sync/writer/API change): onboarding checklist + QuickAdd setup guidance (DD-116), aggregate pacing + last-month bootstrap (DD-117/DD-120), scope-keyed QuickAdd defaults + Ledger Repeat (DD-118), month continuity + mobile Ledger controls (DD-119), plain-cash/opt-in reconcile + mobile sheet (DD-121), wrap/table/touch/rail/bills polish (DD-122); new `e2e/retention-ux-pass.spec.ts`; docs/version `0.37.0`. See [retention-ux-pass.md](retention-ux-pass.md) |
| UX Decisions Pass | ✅ Done locally at `v0.36.0` (IDB v21 unchanged; no schema/migration/sync/writer/API change): device-local `hideAmounts` persistence (DD-114) and app-wide mask-until-focus monetary inputs via shared `Input` masked mode/`MaskedInput`/`useMaskUntilFocus` (DD-115); non-monetary fields remain visible; updated hidden-mode tests/E2E; docs/version `0.36.0`. See [ux-decisions-pass.md](ux-decisions-pass.md) |
| UX Quality Pass 2 | ✅ Done locally at `v0.35.2` (IDB v21 unchanged; no schema/migration/sync/writer/API change): residual `hideAmounts` masking for `/payout`, computed form previews, transfer fee preview and keypad evaluation; CSV amount-only error masking + account-name preview; Ledger/inline confirm/+ Add Ticker focus restoration; valid ARIA IDREFs and mobile passbook toggle semantics; >100% utilization ARIA + reconcile selected state; below-`lg` touch targets; nowrap reconcile/Overview/Snapshot figures; persistent visible Settings/ManageTickers labels; docs truth-up + version 0.35.2. See [ux-quality-pass-2.md](ux-quality-pass-2.md) |
| UX Quality Pass | ✅ Done locally at `v0.35.1` (IDB v21 unchanged; no schema/migration/sync/writer/API change): complete `hideAmounts` masking across Settings/CSV/Portfolio/Stocks/Copy Summary/Payout/BudgetEditor unfocused inputs (DD-113), BudgetEditor both-dirty-scope saves + combined status + partial-failure refresh/retry (DD-112), Overview extra-category guard, differing-only Copy-last-month dirty tracking, heading focus ring + compact sticky footer geometry (320×640/390×844), IDB budget-target precedence alignment, roving tablists on Plan/Accounts/Payout cycle chips, ≥44px Ledger account links below `lg`, Twilight Overdue badge AA contrast, README/specs truth-up + DD-112/DD-113. See [ux-quality-pass.md](ux-quality-pass.md) |
| Account-Scoped Quick Add & Passbook Editing | ✅ Done at `v0.39.0`: ephemeral `accountContext` + pure resolver for locked Outflow/Inflow/Refund/Transfer out-in entry, hidden locked rail/templates, direction control/counterparty rail, archived/self-transfer guards, all four hub/detail Add/Pay callers; passbook Edit via shared `EditTransactionModal` owned by AccountDetailContent (desktop/mobile explicit Edit, accessible mobile card, filtered Ledger deep link, archived edit preserved, in-session balance/reconciliation refresh). No IDB/schema/sync/migration change. See [account-ledger-entry-and-edit.md](account-ledger-entry-and-edit.md) |
| QuickAdd Templates & Due/Payday Suggestions | ✅ Done locally at `v0.34.0`: IDB v21 (18 stores), local/reviewable migration `021` (`transaction_templates`, `occurrence_resolutions` revision RPC whitelist), QuickAdd template strip + inline save + Settings Templates CRUD, conditional Overview Due & Payday card with explicit Review & Log / reversible Skip, atomic confirmed-due transaction + resolution, zero silent writes, deterministic seed/E2E matrix. See [templates-and-due-suggestions.md](templates-and-due-suggestions.md) |
| Overview Tab Redesign | ✅ Done at `v0.31.0` (order/layout superseded by `v0.32.0`): decision-first Hero/Budget health/inline focused Budget Targets editor/Accounts Snapshot/Recent/Balance Sheet/unified Expense-first Breakdown, 320px legibility and touch-target fixes, preserved month/budget/migration/empty/loading contracts, no schema/sync change. See [overview redesign spec](overview-redesign.md) and [trend charts spec](overview-trend-charts.md) |
| Design Review Fixes + Overview Trend Charts | ✅ Done at `v0.32.0`: new Overview order/layout + CashFlowTrendChart/BalanceSheetSummary sparkline, `hideAmounts` geometry masking, Available Balance pristine/draft/explicit-0 handling, Ledger all-width KPIs, ≥44px below `lg` touch targets, QuickAdd sticky footer/chip rails, AA no-opacity zero/inactive rows, responsive legacy `/payout` rows, offline-safe lazy Stocks catalog + single empty state, docs/tests/version. No schema/sync/dependency change. See [overview-trend-charts.md](overview-trend-charts.md) |
| Seed Data Removal | ✅ App starts clean |
| Category Reordering | ✅ sortOrder field, DB v6 migration |
| Bottom Tab Bar | ✅ Mobile fixed bottom nav |
| CI Pipeline | ✅ GitHub Actions: lint, typecheck, test, build |
| Auto-Backup | ✅ Daily localStorage snapshot with restore button |
| CSV Validation Hardening | ✅ Duplicate-account transfer rejection + negative balance warning |
| IDB Quota Check | ✅ Pre-import storage quota warning (>80%) |

### Deferred

*None currently.*

---

## 12. Known Design Decisions

| Decision | Rationale |
|---|---|
| `idb.ts` unsplit (~1155 lines) | DB code is tightly coupled. Splitting scatters without benefit. |
| `useAccounts`/`useCategories` not generic | Meaningful differences between them. Generic adds more code than it saves. |
| `redirect()` replaced with `router.replace()` | Next.js 16 throws mid-render, corrupts hooks ordering. |
| Payout doesn't create ledger transactions | Calculator only. Phase 1 scope. User confirmed. |
| Cache retained on sign-out and user switch | Unsynced offline work belongs to the owner; wiping it lost data. A mismatched or unmarked cache fails closed instead of being reassigned. |
| `lastUserId` localStorage marker | Names the cache owner so the verdict can be bound to a specific identity, not a boolean. |
| Monotonic counter for sync ordering | `Date.now()` collides during bulk import. `++syncSeqCounter` guarantees FIFO. |
| Managed writes require an RPC | Direct PostgREST writes cannot prove the current generation |
| Full paginated reconciliation on generation change | Supabase caps selects at 1000 rows; partial replacement loses rows |
| Pending managed edits surface a conflict | Preserves user work and the queue |
| Local marker adoption | Offline import remains usable before sign-in |
| A fenced push keeps its queue entry | Retry counting would drop the user's write even though only explicit resolution can fix the generation |
| Local marker adoption is one transaction | Separate check, copy, and delete can overwrite a user marker or delete a newer local marker |
| Conflict preparation re-reads the marker | Reading before the transaction can rebuild and overwrite a marker changed by a concurrent import |
| Transaction filter query in a private hook | `useTransactionFilterState` owns URL/mirror precedence, one-time restore, and the two-stage Next history publish. The filter spec records the installed 16.2.9 restore-publish evidence and the upgrade recheck. The list keeps filter derivation and rendering; no generic URL hook without a second consumer. |

---

## 13. Stock Portfolio Tracker (✅ Phase 2 Complete)

### 13.1 Data Model (4 new IDB stores — v11→v13)

**`stocks`** — tickers tracked:

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| ticker | string | Bare ticker, no `.PS` (e.g. `"BDO"`, `"SM"`) |
| type | `'stock'` \| `'fund'` \| null | `stock` = PSE-listed/price-tracked, `fund` = UITF/manual NAVPU |
| name | string | Full company name |
| currentPrice | number \| null | From API or manual entry |
| priceUpdatedAt | number \| null | |
| sortOrder | integer | |
| createdAt, updatedAt | number | |

**`stockTransactions`** — buy/sell log:

| Field | Type |
|---|---|
| id | uuid |
| stockId | uuid |
| date | ISO date |
| type | `'buy'` \| `'sell'` |
| shares | number |
| pricePerShare | number |
| fees | number (default 0) |
| totalAmount | number |
| notes | string \| null |
| createdAt, updatedAt | number | |

**`dividends`** — dividend log (v13 expanded):

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| stockId | uuid | → Stock.id |
| exDate | string | Ex-dividend date "YYYY-MM-DD" |
| payDate | string | Payment date "YYYY-MM-DD" |
| type | `'cash'` \| `'stock'` | |
| qty | number | Shares held at dividend time |
| rate | number | Per-share dividend rate (PHP) |
| amount | number | Net amount (= qty × rate − fee for new records; gross for legacy) |
| fee | number | Withholding tax / deductions (PHP) |
| dividendYield | number \| null | User-entered yield % |
| sharesReceived | number \| null | Stock dividends only |
| notes | string \| null | |

Portfolio dividend totals retain the expanded `qty × rate − fee` calculation and legacy `amount` fallback; missing or non-finite legacy numeric fields are treated safely so the summary cannot display `NaN`. PortfolioSummaryCard consumes the current StocksPage `HoldingsResult`, so dividend totals refresh after dividend create, edit, delete, and sync reloads.

### 13.2 Price Source

**Phisix API** (`phisix-api3.appspot.com`) — community-maintained PSE data, CORS-friendly. Previously Yahoo Finance v8 (`b024f74` → Yahoo CORS issues), switched to Phisix (`703a35c`).
- Bare ticker, no `.PS` suffix
- Batch fetch from `/stocks.json`, matched against user's portfolio
- Fetch on button press only (no polling)
- Manual price override for funds (type = `'fund'`)

### 13.3 Screens

| Route | Content |
|---|---|
| `/stocks` | Holdings table → 3-section tabs (Holdings, Transactions, Dividends) |
| Settings → Manage Tickers | Stock/Fund CRUD + reorder + type selection |
| Dashboard | Portfolio summary card (total value, invested, dividends, gain/loss) |

### 13.4 Bottom Tab Bar

The mobile fixed bottom navigation has five slots: Overview, Accounts, center `[+]` Quick Add, Ledger, and Plan. Settings is the header gear link. There is no Tab Visibility toggle; obsolete `localStorage.tab_prefs` controls were removed.

### 13.5 Portfolio API Server

Local Express API (`server/index.ts`) for AI assistant integration. See [`server/README.md`](../server/README.md).

## 14. What's Left

- **Dividend → expense tracker integration** — auto-create income transactions from dividend records (deferred — separate tracking layer for now)

### Import sync correction (0.18.3)

CI test typing uses record-shaped remote mock rows and supported accessible-name role queries; application behavior and release version are unchanged.

See the [sync contract](local-first-sync-supabase.md#import-sync-correction-0183) for stale-cycle fencing, queued-edit replay, and actionable LWW conflicts, and the [Settings import contract](csv-import.md#import-sync-correction-0183) for live status, recovery explanations, and missing-account review.
