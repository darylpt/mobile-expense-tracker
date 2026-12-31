# Retention & Discoverability UX Pass

**Status:** Implemented locally at `v0.37.0` (2026-12-30) — Builder verified; Lead review/commit pending. Follow-up `v0.39.0` (DD-130) makes QuickAdd setup-notice links atomic 44px action rows with ≥8px gaps — see [`quick-add-polish-pass.md`](quick-add-polish-pass.md).
**Target version:** `v0.37.0` (minor: retention/discoverability UX additions and defects; no schema/IDB version/migration/sync/writer/API change)
**Base:** `5abb098` (`feat/ux-gap-pass-3`, v0.36.0) → worktree branch `feat/retention-pass`
**Source:** Architect + Scout source scan + Design Checker full retention/nook audit (2026-12-30)
**Decisions consulted:** DD-001–DD-009, DD-101–DD-115. Preserves DD-004/DD-110/DD-111 (locked Overview order/density); no supersession. New DD-116–DD-122 below record additive UX rules the user requested (better budget tracker + more usable/engaging for lazy/non-exploring users).

---

## 1. Scope & approval

User explicitly asked for improvements/additions that make the app a better budget tracker and increase use by users who don't explore or open it often. Implement safely with existing local data/contracts only (no schema/migrations/sync/writer/API/paid services/external APIs). Keep all active decisions (tokens-only, no raw palette/opacity, `.tabular-money`/no-wrap figures, 44px below `lg`/compact desktop, AA, focus/ARIA, scope/generation fences, locked Overview order, explicit-save/no silent writes, masking DD-114/DD-115).

**Parked / do NOT implement in the v0.37.0 pass (requires schema/product/contract decision or supersession):**
- Cash-denomination `accountId` schema/CSV/sync migration (D7) — only add a safe UI guard (single-cash-account check) until schema approved. **Follow-up v0.38.0:** DD-124 adopted `accountId` (IDB v22 + live migration 022) and retired the DD-121 single-cash guard; multiple/archived cash accounts now have independent scoped pickers; legacy `accountId: null` rows stay preserved but ignored.
- Pay Card CTA inside Overview liability rows (conflicts DD-110/DD-111 density lock). **Follow-up v0.38.0:** DD-123 records a narrow exception — compact inline Pay action on active owed liability rows only, preserving locked section order/density; opens prefilled QuickAdd with explicit Save.
- Service worker/offline cache/push notifications/install prompt or A2HS hint; auto-seeding starter accounts/categories/budgets; auto-copy budgets at rollover without explicit Save; synced preferences; new nav tab/calendar/streak/receipts/multi-currency/external APIs. **Follow-up v0.38.0:** DD-125 delivers a device-local dismissible A2HS install hint + build-generated versioned offline app-shell service worker (no backend); **push notifications remain explicitly declined**; auto-seeding/auto-copy/synced preferences/new nav remain out of scope.
- Choosing an automatic source account for due liability-bill Review & Log (avoid guessing a financial source); fix only the false archived error and show neutral guidance.

---

## 2. Work packages

### W1 — First-run onboarding & empty-state guidance (DD-116)

1. **Getting-started checklist on the empty Overview (`MonthlySummaryCard` empty-data gate):**
   - Add a local-only, read-only `GettingStartedChecklist` (e.g. `src/components/summary/GettingStartedChecklist.tsx`) derived from existing context (`accounts`, `categories`, transaction presence via existing loading/data state; optionally budget/template counts if cheap) with steps:
     1. Add an account (done if any active account; link `/settings?section=accounts`)
     2. Add expense categories (done if any expense category; link `/settings?section=categories`) — include import-your-sheet alternative link to `/settings?section=data`
     3. Record your first transaction (primary button opens QuickAdd when prerequisites exist; otherwise explains adding account/categories first) — and optionally set a first budget link `/plan?tab=budgets`
   - Keep existing `No data yet` heading, existing explanatory sentences, and the exact `Open Settings` link (`/settings`) so current onboarding contract/tests remain valid; add the checklist alongside rather than replacing those strings. Keep the empty-state slot unchanged in populated Overview order (DD-004/DD-110/DD-111).
   - Show progress/checked states with text + icon (not color alone), accessible list/heading, 44px controls below `lg`, token-only styling, no overflow at 320/390/768/1280.
   - Unit/component tests + empty-state E2E (fresh blank profile or no-data fixture). Update `specs/ui-accessibility-onboarding.md`.
2. **Actionable QuickAdd setup guidance (`QuickAddSheet`):**
   - When accounts and/or categories for the selected type are missing, show a concise setup notice at top of the sheet body (and beside empty chip rail if helpful) with links to `/settings?section=accounts` / `/settings?section=categories`; append "Add one in Settings" to missing-account/category validation copy. Keep Save validation behavior/disabled states; do not auto-create data. Tests in `QuickAddSheet.test.tsx` + E2E no-account flow.
3. **Copy/discoverability polish:**
   - Settings mobile hub label `Category Mapping` → `Categories` (keep section URL/testids; desktop already Categories).
   - `PayoutPlanBoard` empty copy: plain language, remove raw `/payout` route mention/personal example account names if present; keep legacy link accessible with clear text (`Open legacy payout calculator` or similar).
   - `InstallmentBillsPanel` no-liability link → `/settings?section=accounts` (not generic `/settings`).
   - Inline template save feedback: after saving a template from QuickAdd, show polite status/link hint: add a schedule in `Settings → Templates` to receive Due & Payday suggestions (`/settings?section=templates`); keep existing saved status text/tests updated accordingly.
   - Settings liabilities/hidden feature hints: only where copy is unclear; no clutter.

### W2 — Budget habit & continuity (DD-117, DD-119, DD-120)

1. **Aggregate current-month pacing line (DD-117):**
   - In `BudgetWatchlist` summary slot (preserve DD-102 labels/tone, DD-111 slot placement), when the selected month is the current calendar month and there is at least one budgeted row with positive net `Left` and **no over/unbudgeted exceptions** (mirror DD-102 green rule), add one muted/secondary line under the summary strip: `≈ ₱X/day left for N day(s)` using existing `getMonthPacing`/`getDailyAllowance` (`remaining = totalDifference`, mask amount under `hideAmounts`). Omit when past/future month, no budgets, exceptions, or non-positive remainder. Do not alter Planned/Spent/Left labels or status colors. Pure helper tests + BudgetWatchlist/Overview/Plan tests.
2. **Budget bootstrap from last month's spending (DD-120):**
   - Add pure helper in `src/lib/budgets.ts` computing previous calendar month per-category spending using the same refund/fee/transfer semantics as `buildBudgetProgress` (`monthTransactions` includes fees/refunds; reconciliation excluded; categoryId resolution) and pass it to `BudgetEditor`.
   - Add a draft-only action `Use last month's spending` beside `Copy last month` in `This month` scope: fills month drafts with previous month's spent amounts per category (cents preserved/format), marks only differing rows dirty (DD-112), respects `hideAmounts`, disabled while saving, **never writes until Save**. Works across year boundaries; zeros/empty previous spending leave blank/0 appropriately. Tests `budgets.test.ts`, `BudgetEditor.test.tsx`, E2E.
   - Make the budgetless state actionable: when the Monthly Budget has categories but no targets/budget activity (`totalPlanned === 0` and no spent/budgeted rows of significance; inspect existing rows semantics), render an inline prompt/callout inside the budget card (preserve locked Overview slot) with `Set up budgets` (opens editor) and, when previous-month targets/spending exist, hint `Copy last month` / `Use last month's spending`. Keep existing health empty hint/testids where still applicable. Unit/E2E.
3. **Month continuity (DD-119):**
   - Add a compact `This month` button whenever the displayed month ≠ current calendar month on Overview hero (`OverviewHero`), Plan Budgets month selector (`plan/page.tsx`), and Ledger month controls/header (`TransactionList`); clicking sets `monthYear`/URL to current month via existing mechanisms. No change when already current.
   - Month rollover awareness: if the app remains mounted across a month boundary while the user was viewing the month that *was* current (selected month equals previous current month and new current month differs), advance selected month to the new current month on visibility/focus change; never override deliberate past/future-month browsing. Implement carefully with refs/timers/timezone-safe `getCurrentMonthYear`, add unit tests with fake dates/timers and visibility events; no polling loop.
   - Mobile Ledger month discoverability: the header month chip becomes an interactive control (opens/toggles existing month navigation or reveals compact prev/next + month) instead of a static badge; or render a compact prev/next + month row always visible below title on `<lg`. Keep Filters/All time/Shared Month sync; 44px targets; desktop layout preserved. Tests/E2E.

### W3 — Faster repeat logging (DD-118)

1. **Persist last-used QuickAdd sticky defaults (non-monetary) across sessions:**
   - In `QuickAddSheet`, persist only non-monetary sticky selections (`type`, `category`/ids, `fromAccount`, `toAccount`, and entryKind if part of sticky state) in a device/scope-keyed `localStorage` entry (scope key including auth state/user id/generation/verified marker, following existing scope patterns). Never persist amount, fee amount, description/note, date, template selection, or other sensitive text.
   - On open/rehydrate, restore saved defaults only when they still exist and are active/not archived/missing for the current scope; otherwise clear/fallback via existing archived/missing sanitization. On scope change, ignore old-scope data and reset/keep scope-isolated. If no saved defaults and exactly one active account (and/or exactly one category for the selected type), preselect unambiguously to reduce taps; otherwise keep explicit choices. No writes to IDB/Supabase; localStorage access guarded try/catch.
   - Update `specs/quick-add-sticky-defaults.md` (scope-keyed persistence clarification) and tests: hydration, archived-account clear, scope isolation, no amount/description persistence, E2E reload keeps defaults while amounts/description clear.
2. **Ledger `Repeat` action:**
   - Add `Repeat` to mobile Ledger row action menu and desktop row actions for non-reconciliation transactions; opens QuickAdd prefilled from that transaction (same type/entryKind, category/categoryId, from/to accounts, fee fields, description, amount; date reset to today). Reuse existing `QuickAddContext` prefill and archived/missing-reference guards (archived referenced accounts handled by existing QuickAdd safeguards/labels); no write until Save; omit or disable for `reconciliation_adjustment` rows. Ensure keyboard/focus restore semantics: menu closes, QuickAdd opens with focus; closing QuickAdd returns focus to row trigger where feasible. Tests `TransactionList.test.tsx`, QuickAdd tests, E2E repeat journey.
   - **v0.38.2 clarification (DD-126):** when `hideAmounts` is on, any open (including a Repeat-prefilled non-empty amount) stays masked (empty value/`****` placeholder, no `₱` prefix) with heading focus inside the trap, and is revealed only by deliberate native focus or keypad interaction; Done with zero prior keypad interactions remasks and moves focus to the Keypad toggle; closing/reopening does not leak the previous amount. See [`quick-add-ux-pass.md`](quick-add-ux-pass.md).

### W4 — Reconciliation & cash usability defects (DD-120/121)

1. **D1 liability-bill Review & Log false archived error (`QuickAddSheet`/`due-suggestions`):**
   - Missing required source account from a suggestion prefill must NOT be classified as archived/unavailable; show neutral inline hint/validation `Choose a source account` (or equivalent) and no `role=alert` archived error until a referenced id is actually archived/missing. Preserve archived-template errors for real archived refs. Add tests for credit-card bill Review & Log from Overview and `/plan?tab=bills` (no false alert, To Account prefilled, neutral source guidance).
2. **D2 cash denomination mode UX (no schema change):**
   - Default Cash Wallet/Cash accounts to plain total entry (auto-save existing behavior). Enter denomination mode only when an existing denomination snapshot for today exists or the user explicitly toggles it.
   - Move/mount denomination picker out of narrow Current cell/card into a full-width expandable region below the row/card (mobile & desktop), preserving compact table rows; ensure no horizontal overflow 320–1280.
   - Fix conflicting save models: make behavior coherent so there is one clear save state for Cash (prefer auto-saving/managed via same snapshot flow or a clearly labeled explicit breakdown save that does not auto-save a conflicting total; whichever chosen must keep single source of truth). Toggling plain → denominations must not show ₱0.00 while Difference/Post Adjustment still reflect a nonzero saved total: preserve/seed the entered total or prompt/keep snapshot consistent (e.g. don't overwrite/recompute mismatch); implement deterministic behavior + tests.
   - Keep post-adjustment semantics, `hideAmounts` masking (D2 fields counts remain non-monetary unless existing masked display), and `available-balance` contract/spec updates.
   - **D7 guard:** because `cashDenominations` is not scoped per account in current schema, only offer/allow denomination mode when exactly one active cash-type account/row context exists (or otherwise hide/disable toggle with helper); document schema/accountId limitation as parked requiring migration/sync change; add tests with multiple cash accounts showing safe plain-only behavior.
3. **D3 mobile Reconcile selection visibility:**
   - At `<lg` on `/accounts?tab=reconcile`, tapping a row must show the reconcile form immediately: either render `ReconcileDrawer` inline directly beneath the selected row or open it as a mobile sheet/drawer with `useDialogBehavior` focus trap/Escape/restore; scroll/focus the form heading/selected row. Desktop side-by-side layout stays. Keep `aria-pressed` selection, existing row/scope tests, Add focus/scroll E2E proving visible feedback at 390×844 and 320×640.

### W5 — Mobile density, truncation, touch & template polish (DD-122)

1. **D4 remove identity truncation:** mobile Settings account/category cards, mobile AccountPassbookTable headline, mobile Ledger transaction headline, and Overview `RecentTransactionsStrip` secondary line: replace `truncate` with wrapping/`line-clamp-2`/`break-words` where needed so account names/descriptions are readable; keep numbers nowrap/aligned; verify no overflow at 320/390 and no layout break 768/1280.
2. **D5 Templates table actions:** at desktop `/settings?section=templates`, action buttons (`Use in Quick Add`, Edit, Delete/reorder) stay single-line/scannable (widen action column / nowrap / compact overflow menu with accessible labels) instead of stacking/wrapping; verify 1280×900 row height/readability; keep 44px below lg and existing mobile cards.
3. **D6 Installment Edit target:** ensure all inline bill action buttons (Edit/`+1 Paid`/Pause/Delete) are ≥44px wide/tall below `lg` (`min-w-11` etc.), compact desktop.
4. **I6 Payout mobile cycle rail:** at `<md`, cycle tabs must not clip/hide second cycle without cue: wrap into multi-row/flex-wrap or show edge fade + auto-scroll selected chip; all cycles discoverable at 320/390; keep keyboard roving/aria selected. Add E2E overflow/visibility assertion.
5. **I8 broken template chips in QuickAdd:** reuse existing template broken-reference inspection to mark chips whose account/category is archived/missing with visible/accessible warning indicator (not color alone) while keeping selection error guidance or clearly directing to `/settings?section=templates`; Settings list behavior unchanged; tests.
6. **I9 Bills summary mobile compact:** make `/plan?tab=bills` summary cards compact at 320/390 (e.g. 2/3-col compact grid or inline strip) so bills list isn't pushed far below fold; figures nowrap, AA, 44px unaffected; verify overflow.
7. **DD-122 record** these responsive/mobile discoverability rules (and D5/D6/D4) in register/spec docs.

---

## 3. Register & docs

Add accepted decisions to `DESIGN_DECISIONS.md` with rationale/source/conflict log (no supersessions; explicit preservation of DD-004/110/111):
- **DD-116** First-run getting-started checklist + QuickAdd setup guidance + empty-state actionability (empty Overview slot only).
- **DD-117** Aggregate safe-to-spend/current-month pacing line (additive to DD-102/DD-108; kept inside budget slot; omitted with exceptions).
- **DD-118** Scope-keyed persisted non-monetary QuickAdd sticky defaults + Ledger Repeat prefill (extends `quick-add-sticky-defaults.md`; never persists amounts/descriptions).
- **DD-119** Month continuity: `This month` reset + safe rollover awareness + mobile Ledger month control (never override deliberate browsing).
- **DD-120** Budget bootstrap: `Use last month's spending` draft-only action + actionable budgetless prompt (clarifies DD-101/103/112).
- **DD-121** Reconciliation usability: plain-total default for cash, opt-in full-width denomination breakdown with coherent save/flat-total integrity + single-cash-account guard (schema-scoped denominations still parked); mobile inline/sheet reconcile visibility.
- **DD-122** Mobility/discoverability polish: wrap identities instead of truncating, templates action layout, touch targets, visible payout cycle rail, broken-template indicators, compact bills summary.

Update new spec `specs/retention-ux-pass.md` (this plan + verification), `specs/README.md` index, `specs/project-spec.md` (version/routes/features), `DESIGN.md`, `specs/ui-accessibility-onboarding.md`, `specs/quick-add-sticky-defaults.md`, `specs/budget-ux-improvements.md`, `specs/available-balance.md`, `specs/payout-calculator.md`, `docs/design-audit.md`/seed if needed, `ARCHITECTURE_MAP.md`, `specs/state.yaml`; version bump `npm run version:bump minor` (0.36.0 → **0.37.0**). Test counts updated to observed final values.

---

## 4. Binary acceptance rubric

| ID | Check | Pass condition |
| --- | --- | --- |
| R1 | Getting started | Empty Overview shows checklist with correct done/not-done steps, deep links, primary QuickAdd CTA once eligible, preserves `No data yet`/existing copy/`Open Settings`; accessible/token/overflow-free 320–1280. QuickAdd shows setup guidance/links when accounts/categories missing and no false archived error. Tests/E2E. |
| R2 | Aggregate pacing | Current-month budgeted clean case shows `≈ ₱X/day left for N day(s)` in summary; masked under hideAmounts; omitted past/future/no-budget/exception cases; labels/tone unchanged. Unit + component + E2E. |
| R3 | Budget bootstrap | `Use last month's spending` fills drafts from previous-month spend (refund/fee/categoryId semantics, year boundary, draft-only, differing-only dirty, hideAmounts) and budgetless prompt opens editor with actionable hint; no writes until Save. Tests/E2E. |
| R4 | Month continuity | `This month` button appears only when viewed month≠current on Overview/Plan/Ledger and returns correctly; rollover awareness updates only viewing old-current month on visibility/focus without hijacking deliberate browsing; mobile Ledger month control discoverable/44px; tests. |
| R5 | QuickAdd persistence | Non-monetary sticky defaults persist per verified scope, survive reload, never persist amount/fee/description/date, sanitize archived/missing/category-type invalids, isolate scopes; tests/E2E. |
| R6 | Ledger Repeat | Repeat present for non-adjustment rows (mobile menu + desktop), prefilled accurately with today date, opens QuickAdd without writes, archived refs handled, adjustment excluded; tests/E2E. |
| R7 | Liability due prefill | Credit-card bill Review & Log from Overview and Bills opens QuickAdd with To Account prefilled, no false archived alert, neutral `Choose a source account` guidance; real archived templates still alert. Tests. |
| R8 | Cash denomination UX | Cash opens plain-total default; denomination mode opt-in or existing snapshot; full-width picker below row/card; single coherent save behavior; no mismatch (total 0 vs nonzero difference) on toggle; multi-cash guard hides/disables denominations safely; no schema change; tests/E2E at 320–1280. |
| R9 | Mobile Reconcile | Selecting account on mobile immediately reveals reconcile form (inline below row or sheet) with visible focus/scroll and all existing controls; desktop layout intact; E2E 320/390. |
| R10 | Mobile/tablet polish | Names/headlines wrap without identity truncation; Templates actions readable single-line at 1280; Installment action buttons ≥44px below lg; Payout cycles all discoverable 320/390; broken template chips marked accessibly; Bills summary compact on mobile; no overflow/AA regressions. E2E. |
| R11 | Docs/version | DD-116–DD-122 + docs/specs/index/state/map/onboarding/sticky/budget/available-balance/payout updates; 0.37.0 consistent; check:docs/check:version pass. |
| R12 | Regression gate | Full lint/tsc/Jest/build + targeted Playwright (existing + new retention spec) pass; no schema/IDB version/migration/sync/writer/API change; no weakened tests; no supersession of DD-004/110/111. |

---

## 5. Verification commands

From `/home/user/.paseo/worktrees/33zbudps/expense-retention-pass`:

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test e2e/ux-decisions-pass.spec.ts e2e/budget-ux.spec.ts e2e/quick-add-summary.spec.ts e2e/overview-redesign.spec.ts e2e/available-balance*.spec.ts e2e/phase1-passbook-revamp.spec.ts e2e/phase2a-typed-accounts.spec.ts e2e/phase2b-payout-plan.spec.ts e2e/phase3-ledger-semantics.spec.ts e2e/templates-due-suggestions.spec.ts e2e/accessibility-revamp.spec.ts e2e/ux-quality-pass*.spec.ts --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
npm run check:version
npm run check:docs
```

Include any new retention spec; run Design Checker/review after implementation and resolve findings before commit. Stop all servers/processes. No SQL suites expected (no schema/sync/migration/writer change).

---

## 6. Handoff

- Builder implements W1–W5/R1–R12, runs verification, reports files, rubric status, exact command results, deviations/blockers. Builder does not commit/push/deploy.
- Lead owns independent review, Design Checker re-audit, and local commit. If an item threatens a locked decision or requires schema/product approval, stop and report; do not guess.


---

## 7. Implementation & verification record (Builder, 2026-12-30)

**Version:** `0.37.0` (`npm run version:bump minor`, `check:version` passes across 5 files). No schema, IDB version, migration, sync, writer, or API change. Locked Overview order/density (DD-004/DD-110/DD-111) and masking rules (DD-114/DD-115) preserved. Parked items not implemented: per-account `cashDenominations.accountId` schema/migration, Overview Pay Card CTA/density changes, SW/push/A2HS, auto-seeding/auto-copy budgets, synced preferences, new nav/report/multi-currency.

**Implementation notes:**
- W1: `GettingStartedChecklist` rendered in empty Overview below existing copy/`Open Settings`; QuickAdd setup notice + validation suffix + neutral source-account guidance; Settings mobile `Categories`; plain Payout copy + legacy label; Installment accounts link; template schedule hint.
- W2: `getAggregatePacingLine`, `getPreviousMonthSpendingByCategory`, `hasPreviousMonthBudgetHistory`; `BudgetEditor` draft-only `Use last month's spending` with compact mobile toolbar; `BudgetWatchlist` summary pacing line + budgetless prompt; `useMonthRollover` (visibility/focus only), `This month` on Overview/Plan/Ledger, mobile Ledger month row.
- W3: QuickAdd scope-keyed `localStorage['expense_tracker_quick_add_defaults_v1']` non-monetary sticky defaults with sanitization/single preselect; Ledger mobile/desktop `Repeat` prefill (adjustment excluded, no write until Save, focus restore).
- W4: QuickAdd neutral guidance for missing suggestion source; `CashDenominationInput` fallback total + explicit `Save Breakdown` (counts + reconciled total together); plain-cash default, snapshot auto-entry, full-width picker below row/card, single-active-cash guard (multi-cash plain only); mobile reconcile sheet (`useDialogBehavior`, heading focus/scroll, Escape/focus restore) with desktop side-by-side preserved.
- W5: wrap/line-clamp identities, single-line desktop template action column, ≥44px installment actions, wrapped Payout mobile rail, accessible broken-template chip indicators, compact 2/3-col bills summary.
- Docs: DD-116–DD-122 + conflict log; `DESIGN.md`, `specs/README.md`, `specs/project-spec.md`, `specs/ui-accessibility-onboarding.md`, `specs/quick-add-sticky-defaults.md`, `specs/budget-ux-improvements.md`, `specs/available-balance.md`, `specs/payout-calculator.md`, `docs/design-audit.md`, `ARCHITECTURE_MAP.md`, `specs/state.yaml`, `README.md` updated.

**Verification (observed):**
- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — 98 suites / 1276 tests passed.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — success (13 static routes, no lockfile-root warning).
- Targeted Playwright (`--project=chromium --project=mobile --workers=1 --retries=0`): plan §5 specs + new `e2e/retention-ux-pass.spec.ts` — 205 passed / 1 pre-existing viewport-conditional skip (0 failures).
- **Review follow-up fixes (2026-12-30):** Cash plain-total saves clear stale breakdowns and saved plain totals win over conflicting breakdown loads/auto-open across Available Balance, ReconcileDrawer, and CashDenominationInput; Overview/Plan month rollover resets/closes the budget editor session; due-suggestion prefills clear unsupplied sticky accounts; QuickAdd waits for loaded accounts/categories before hydrating/writing sticky defaults and preserves fee entries; setup-hint suffix only appends when prerequisites are missing with distinct link labels; archived cash rows cannot toggle/share denomination mode; Templates desktop table fits its 1280 card without internal horizontal scroll; negative previous-month spending stays pristine; saved breakdown indicator resets with date/scope. Regression tests added in `page.cash-coherence.test.tsx`, `CashDenominationInput.test.tsx`, `ReconcileDrawer.test.tsx`, `page.liability.test.tsx`, `MonthlySummaryCard.test.tsx`, `plan/page.test.tsx`, `BudgetEditor.test.tsx`, `QuickAddSheet.test.tsx`, `GettingStartedChecklist.test.tsx`, `TemplatesSection.test.tsx`, and E2E helpers/assertions updated.
- `npm run check:version` / `npm run check:docs` — pass.

**Rubric:** R1–R12 satisfied (see tests/E2E mapped below); deviations: none. Follow-ups for Lead: independent review, Design Checker re-audit, local commit (Builder did not stage/commit/push).
