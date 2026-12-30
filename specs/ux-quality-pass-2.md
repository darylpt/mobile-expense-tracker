# UX Quality Pass 2 — Residual Masking, Accessibility, Focus & Docs

**Status:** Implemented locally at `v0.35.2` (2026-12-30) — Builder verified; Lead review/commit pending. See §7.
**Target version:** `v0.35.2` (patch: bug/accessibility/docs fixes; no schema/IDB version/migration/sync/writer/API change)
**Base:** `aa72e56` (`feat/ux-gap-pass`, v0.35.1) → worktree branch `feat/ux-gap-pass-2`
**Source:** Architect + Scout source/spec review + Design Checker rendered audit (2026-12-30)
**Decisions consulted:** DD-001–DD-009, DD-101–DD-113 (no supersession needed; all findings enforce existing Accepted decisions)

---

## 1. Scope and approval boundary

Implement only defects/gaps that enforce existing documented contracts (masking DD-002/DD-008,
touch targets/roles DD-003, dialog/focus DD-007, `.tabular-money` no-wrap, ARIA validity) or fix
clear usability/accessibility bugs. No product decision or contract change is needed.

**Out of scope / parked (require user approval, do NOT change):**
- Persisting `hideAmounts` across reload (currently session state; handled separately in v0.36.0 DD-114).
- Masking editable user inputs (`QuickAdd` amount, `EditTransactionModal` amount, BudgetEditor
  focused input per DD-113, Reconcile inputs, form fields) — only read-only computed previews
  are masked in this pass.
- Overview density/order (DD-110/DD-111), zero-override reset/inheritance UI, schema/migration/
  sync/writer/API changes, new features, deployment/push.

---

## 2. Work packages

### W1 — Remaining `hideAmounts` display surfaces (DD-002, DD-008)

Mask every read-only displayed amount; keep editable form inputs usable as before.

1. **Legacy `/payout` (`src/app/payout/page.tsx`):**
   - Read `hideAmounts` from `useTransactionContext()`.
   - Mask summary `Total`, allocation-mismatch warning copy, output table rows/totals,
     sub-split displays, mobile cards/totals (lines ~106, 456, 470, 533, 547, 561, 580, 591, 606)
     via `formatSignedPhp(..., { hideAmounts })` or equivalent masked formatter.
   - Keep numeric inputs raw/editable in v0.35.2 (superseded by v0.36.0 DD-115 mask-until-focus for monetary inputs; percentages stay visible). Fix `/payout` labels/state in W3/L1 below while here.
2. **Computed read-only previews in forms (no raw amount leaks when hidden):**
   - `InstallmentBillModal.tsx` (~429,433): `Total preview: ₱… ÷ N terms ≈ ₱…/month` — pass
     `hideAmounts` from `InstallmentBillsPanel`/Plan page; mask displayed amounts, keep term
     count/inputs usable.
   - `StockTransactionForm.tsx` (~232): computed Total preview — pass `hideAmounts` from
     `/stocks`; mask it; keep shares/price/fees inputs raw.
   - `QuickAddSheet.tsx` (~1501-1507) and `TransactionFormFields.tsx` (~425-431): pass
     `hideAmounts` into `formatTransferFeePreview` (helper already supports it); ensure
     `EditTransactionModal` threads `hideAmounts` to `TransactionFormFields`.
   - `QuickAddSheet.tsx` (~1296): inline keypad evaluation `= ₱...` must mask under hidden mode.
   - Add/extend Jest tests (QuickAddSheet, EditTransactionModal, InstallmentBillModal/
     InstallmentBillsPanel, StockTransactionForm/tests) and a E2E hidden-mode check for each.
3. **CSV error-message masking refinement (`CsvImportPreview.tsx`):**
   - Current `maskCsvErrorMessage` replaces all numeric tokens, corrupting non-money diagnostics
     (`Expected 7 columns, got 3` → `**** columns, got ****`, dates masked).
   - Mask only monetary/amount payloads: e.g. `Invalid amount: "..."` → quoted amount → `****`;
     `Expected 7 columns, got N: "<raw line>"` keeps column counts and masks only numeric/currency
     tokens inside the quoted line; leave `Invalid date`/column counts/row text intact. Keep
     unmasked behavior when `hideAmounts` is off. Extend `CsvImportPreview.test.tsx` with all
     four message shapes.
4. **CSV preview account resolution display (`CsvImportPreview.tsx` / `ImportSection`):**
   - Sample Transactions currently render internal account UUIDs in `From → To` because
     `csv-import.ts` mutates parsed names to UUIDs before returning preview data.
   - Display resolved account **names** in the preview (map UUID → name for display via existing
     accounts/parsed mapping) while keeping the UUID import mapping unchanged. Add test asserting
     preview shows names, not UUIDs.

### W2 — Focus management, dialogs & inline confirmations (DD-007)

1. **Ledger row-menu Edit/Delete focus loss (`TransactionList.tsx` ~1218,1227):**
   - Opening EditTransactionModal or delete ConfirmDialog from the row `Transaction actions`
     menu currently lets the menu item unmount and `useDialogBehavior` captures `<body>` as the
     trigger. Capture/retain the row trigger ref and restore/focus it before opening dialogs
     (or pass an explicit return-focus element), so Escape/Cancel/close returns focus to the
     row's `Transaction actions` button. Verify Edit, Delete-Cancel, and Escape. Add tests.
2. **Inline Confirm/Cancel pair focus (Available Balance, ReconcileDrawer, InstallmentBillsPanel):**
   - Post Adjustment → Confirm/Cancel (`available-balance/page.tsx` ~1412-1429 and component
     ~1386-1439), ReconcileDrawer (~614-646), InstallmentBillsPanel delete (~325-352):
     when inline confirm opens, focus **Cancel** first (mirror PayoutColumnCard's pattern);
     on Cancel restore focus to the originating `Post Adjustment` / `Delete` button.
   - Keep existing inline UI; add refs/effects and tests for all three surfaces.
3. **Stocks `+ Add Ticker` focus (`ManageTickers.tsx` ~120-135,238-246,347-348):**
   - On opening add form focus ticker input; on Cancel/Save return focus to `+ Add Ticker`
     button when it remains available; add `aria-expanded`/`aria-controls` only when the form
     target exists. Add test.

### W3 — ARIA validity, semantics & keyboard (DD-003, DD-009)

1. **Resolve `aria-controls` IDREFs to mounted elements (no dangling IDs):**
   - Plan tabs (`src/app/plan/page.tsx:114,131,148`) and Accounts tabs
     (`src/app/accounts/page.tsx:692`): set `aria-controls` only on the active tab (matching
     Stocks) **or** keep hidden panels mounted with `hidden`. Keep `aria-controls` present for
     the active tab; verify all other listed surfaces:
     - DueSuggestionsCard handled toggle (`DueSuggestionsCard.tsx:489` → absent `#due-handled-list` while collapsed)
     - QuickAddSheet controls (`QuickAddSheet.tsx:1159,1591`)
     - AccountPassbookTable expand button/details (`AccountPassbookTable.tsx:468,553`)
     - TransactionList row-menu trigger (`TransactionList.tsx:1200`)
     - PayoutColumnCard row-menu trigger (`PayoutColumnCard.tsx:393`)
   - Choose minimal valid pattern per surface (render attribute only while target exists, or
     mount hidden target); ensure expanded/open state still has valid resolved IDREF. Add
     automated E2E/unit assertions across tabs/menus/expanders.
2. **Mobile passbook nested interactive control (`AccountPassbookTable.tsx:695-801`):**
   - Replace mobile `<div role="button" tabIndex={0} aria-expanded>` wrapping expanded content
     (which contains a `<Link>`) with a real toggle `<button type="button" aria-expanded
     aria-controls>` for expansion and non-button container/row (pointer-click optional),
     keeping the Transactions link outside any button. Mirror desktop semantics, ≥44px target,
     focus ring, and valid `aria-controls` relationship. Add test for no nested interactive
     controls and keyboard expansion.
3. **Credit utilization progressbars over-limit ARIA**
   (`src/app/accounts/page.tsx:226-232`, `src/app/accounts/detail/page.tsx:210-215`):
   - Apply DD-105 pattern when percent > 100: real `aria-valuemax={Math.max(100,
     Math.ceil(pct))}`, real rounded `aria-valuenow`, `aria-valuetext` reporting real percent
     (percentage only; no amounts), while visual fill stays capped. Add tests for >100%.
4. **Reconcile account selector selected state (`src/app/accounts/page.tsx:1040-1052`):**
   - Expose selected row via `aria-pressed` (or `aria-current`) without changing visual
     behavior; add test.
5. **Legacy `/payout` accessibility labels/state:**
   - Derive row input labels from current row name/index (no off-by-one Person N), include row
     identity in sub-split toggle labels (`Enable/Disable sub-split for <name>`), expose mode
     toggle selected state via `aria-pressed` / radio semantics (not color-only). Add tests.
6. **Remaining <44px touch targets below `lg` (DD-003):**
   - Available Balance sub-split label/amount inputs (`available-balance/page.tsx:1530-1548`)
     `min-h-11` below `lg`, compact desktop.
   - ManageTickers Stock/Fund radio labels (`ManageTickers.tsx:262-283`) wrapper ≥44px.
   - StockTransactionForm Buy/Sell labels and checkbox row (`StockTransactionForm.tsx:145-181`)
     ≥44px below `lg`.
   - Settings `Include in Spendable Cash` checkbox/label (`settings/page.tsx:777-787`)
     ≥44px below `lg`.
   - `/login` `Go to Dashboard →` link (`login/page.tsx:144-148`) `inline-flex min-h-11
     items-center` below `lg` (compact `lg:min-h-9` if desired).
   - Keep ≥8px gaps where adjacent, no overflow at 320/390/768; add/extend touch audit E2E.

### W4 — Layout, labels, and typography fixes

1. **Reconcile difference mid-number wrap at desktop (`ReconcileDrawer.tsx:596-602`):**
   - Add `whitespace-nowrap` to `[data-testid="reconcile-difference-value"]` and make its
     container/card accommodate large differences at 1280 (`/accounts?tab=reconcile`); no
     mid-number wrap; verify 320/390/768/1280.
2. **Overview / Accounts Snapshot mid-number wrap risk:**
   - `OverviewHero.tsx:150,168` Net Cash Flow + metric values and `AccountsSnapshot.tsx:67,180,213`
     ending amounts use `break-words`; figures must be `whitespace-nowrap` while labels/
     containers wrap. Add long-amount E2E assertions at 320/390/768/1280 (no mid-figure line
     break, no overflow, no ellipsis/truncation).
3. **Persistent visible form labels** (sighted users; placeholders are not labels):
   - `AccountFormFields` in `settings/page.tsx:751-839` (Account Name, Starting balance —
     currently only a `₱`-prefixed value, Rollup Group, liability Credit Limit/Statement Day/
     Payment Due Day): render visible `<label htmlFor>` or Input `label` tied to ids; keep
     compact layout/no overflow.
   - Settings category add/edit inputs (`settings/page.tsx:1491-1498,1596-1601`): persistent
     visible labels tied to ids.
   - ManageTickers add/edit ticker/name fields (`ManageTickers.tsx:289-311,341-346`): same.
   - Ensure accessible names unchanged/improved; add tests and mobile layout checks.

### W5 — Docs truth-up, tests, version

- Fix stale `resyncAll` store count (`12` → `14`) in `specs/project-spec.md:45,455`,
  `specs/README.md:12`, `specs/sync-conflict-hardening.md:22,66,73` (source of truth
  `idb.ts` `REENQUEUE_ORDER` = 14); fix `specs/README.md:7` malformed table row (4 cells for
  3-column header). Check other drift discovered in README/specs around these areas.
- Add new spec `specs/ux-quality-pass-2.md` (this plan + observed verification), index entry in
  `specs/README.md`, update `specs/state.yaml`, `ARCHITECTURE_MAP.md` verification/baseline notes,
  `DESIGN.md`/`DESIGN_DECISIONS.md` conflict-log row for this pass (no new DD unless a clarification
  is genuinely needed; all fixes enforce existing decisions). Mention legacy `/payout` masking and
  passbook mobile pattern docs if needed.
- Update test counts/observations to actual final results; run `npm run version:bump patch`
  (0.35.1 → **0.35.2**) and version/docs checks.
- Add automated tests: hidden-mode coverage for `/payout`, form previews, CSV errors/account
  names; IDREF validity assertions; focus restoration tests; >100% utilization ARIA; touch
  targets; reconcile wrap; Overview long-amount wrap; visible labels; passbook mobile structure.
  Update `e2e/ux-quality-pass.spec.ts` or add `e2e/ux-quality-pass-2.spec.ts`.

---

## 3. Binary acceptance rubric

| ID | Check | Pass condition |
| --- | --- | --- |
| R1 | Legacy `/payout` masking | With `hideAmounts` on, all display-only payout amounts (total, warning, outputs/sub-splits/mobile) show `****` with no `₱` leak; inputs stay editable (v0.36.0 DD-115 masks unfocused monetary inputs; percentages stay visible). Unit + E2E. |
| R2 | Computed form previews masking | Installment total/monthly preview, Stock total preview, transfer-fee previews (QuickAdd + Edit), and QuickAdd keypad evaluation are masked under `hideAmounts`; raw inputs remain editable (v0.36.0 DD-115 masks unfocused monetary inputs; non-monetary quantities stay visible). Unit + E2E. |
| R3 | CSV masking + names | Parse-error masking redacts only amount payloads (column counts/dates intact); preview uses account names, never raw UUIDs; tests for all error shapes + preview names. |
| R4 | Dialog/inline focus | Ledger row-menu Edit/Delete returns focus to `Transaction actions` on Escape/Cancel/close; Available Balance/Reconcile/Installment inline confirms focus Cancel first and restore originating trigger; `+ Add Ticker` focuses input on open and restores button on cancel/save. Unit/E2E. |
| R5 | ARIA IDREFs | Every rendered `[aria-controls]` resolves to an existing element in active/inactive states across Plan/Accounts tabs, Due toggle, QuickAdd, passbook expand, Ledger/Payout menus; automated checks. |
| R6 | Mobile passbook semantics | No interactive nested inside role=button; real toggle button with aria-expanded/controls; Transactions link outside button; keyboard operable; test. |
| R7 | Utilization + selector ARIA | >100% utilization progressbars expose real valuenow/valuemax/valuetext (percent only); reconcile account row buttons expose selected state (`aria-pressed`); tests. |
| R8 | `/payout` a11y | Row labels match names/positions; sub-split labels include row context; mode toggle exposes aria-pressed/selected state; test. |
| R9 | Touch targets | Sub-split inputs, ManageTickers radios, StockTransactionForm labels/checkbox, Settings spendable checkbox, Login link, and mobile passbook toggle are ≥44px below `lg`, compact desktop, ≥8px gaps, no overflow 320/390/768. E2E audit. |
| R10 | Wrap & labels | Reconcile difference and Overview/Accounts figures never break mid-number; containers/labels wrap; settings account/category + ManageTickers forms have persistent visible labels tied by `for`/`id`; overflow-free 320–1280. Unit/E2E. |
| R11 | Docs/version | Stale 12→14 counts and specs README table fixed; new spec/index/state/map/conflict log updated; 0.35.2 consistent; `check:version`/`check:docs` pass. |
| R12 | Regression gate | Full lint/tsc/Jest/build + targeted Playwright (existing + new specs) pass with no schema/IDB/migration/sync/writer/API changes; no weakened assertions. |

---

## 4. Verification commands (Builder + Lead)

From `/home/user/.paseo/worktrees/33zbudps/expense-ux-pass2` (`node_modules` already installed):

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test e2e/budget-ux.spec.ts e2e/ux-quality-pass.spec.ts e2e/ux-quality-pass-2.spec.ts e2e/payout-calculator.spec.ts e2e/overview-redesign.spec.ts e2e/accessibility-revamp.spec.ts e2e/phase1-passbook-revamp.spec.ts e2e/phase2a-typed-accounts.spec.ts e2e/phase2b-payout-plan.spec.ts e2e/phase3-ledger-semantics.spec.ts e2e/account-archive-hide.spec.ts --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
npm run check:version
npm run check:docs
```

If a new E2E spec name is used, include it in the Playwright command. Run Design Checker
rendered re-audit after review fixes; stop any static server/processes before finishing. No SQL
suites needed because no schema/sync/migration/writer change.

---

## 5. File map (expected)

- Masking: `src/app/payout/page.tsx`, `src/components/plan/InstallmentBillModal.tsx`,
  `src/components/plan/InstallmentBillsPanel.tsx`, `src/components/forms/StockTransactionForm.tsx`,
  `src/components/forms/QuickAddSheet.tsx`, `src/components/forms/TransactionFormFields.tsx`,
  `src/components/forms/EditTransactionModal.tsx`, `src/components/forms/CsvImportPreview.tsx`,
  `src/app/settings/page.tsx` (ImportSection/accounts mapping), `src/lib/csv-import.ts` (only
  preview mapping if needed; do not change import mapping behavior), `src/app/stocks/page.tsx`
- Focus/ARIA/touch/labels: `src/components/summary/TransactionList.tsx`,
  `src/components/accounts/ReconcileDrawer.tsx`, `src/components/accounts/AccountPassbookTable.tsx`,
  `src/app/available-balance/page.tsx`, `src/components/plan/InstallmentBillsPanel.tsx`,
  `src/components/stocks/ManageTickers.tsx`, `src/app/plan/page.tsx`, `src/app/accounts/page.tsx`,
  `src/app/accounts/detail/page.tsx`, `src/app/login/page.tsx`, `src/components/summary/DueSuggestionsCard.tsx`,
  `src/components/plan/PayoutColumnCard.tsx`, `src/components/summary/OverviewHero.tsx`,
  `src/components/summary/AccountsSnapshot.tsx`, `src/components/plan/PayoutPlanBoard.tsx`
- Docs/version/tests as listed in W5.

---

## 6. Review focus / handoff

- Builder implements all W1–W5/R1–R12, runs verification, and reports files changed, per-rubric
  status, exact commands/results, deviations/blockers. Builder does not commit/push/deploy.
- If a fix touches a product behavior not covered by existing decisions, stop and report; do not
  guess or expand scope. Preserve all active decisions (tokens, no raw palette, no opacity dim,
  no window.confirm, 44px below lg/compact desktop, tabular money/no-wrap, locked Overview order,
  Suspense safety, masking contract).
- Lead owns independent review, Design Checker re-audit, and local commit.

---

## 7. Observed implementation & verification (Builder, 2026-12-30)

**Implementation summary (all plan items W1–W5 / R1–R12 implemented):**
- **W1/R1–R3:** Legacy `/payout` masks summary/warning/output/sub-split/mobile displays via
  a masked formatter while inputs stay raw in v0.35.2 (v0.36.0 DD-115 adds mask-until-focus for monetary inputs); `InstallmentBillModal` accepts/threads
  `hideAmounts` from `InstallmentBillsPanel`, `StockTransactionForm` from `/stocks`,
  QuickAdd/TransactionFormFields transfer-fee previews + QuickAdd keypad evaluation mask
  (v0.36.0 DD-115 masks unfocused monetary inputs too),
  and `EditTransactionModal` threads `hideAmounts` from `TransactionList`. `CsvImportPreview`
  masks only amount payloads (`Invalid amount` quoted value; numeric/currency tokens inside
  the quoted column-error source line) and resolves account names from the parsed account
  list instead of showing UUIDs (import mapping unchanged). Tests cover all four CSV error
  shapes + preview names.
- **W2/R4:** Ledger mobile row-menu Edit/Delete focus the row trigger before opening dialogs
  so Escape/Cancel restores there; Available Balance `PostAdjustmentControl`, `ReconcileDrawer`,
  and `InstallmentBillsPanel` render Cancel first, focus Cancel on open, and restore the
  originating trigger on cancel; `ManageTickers` `+ Add Ticker` focuses the ticker input on
  open, restores the button on Cancel/Save, and exposes `aria-expanded`/`aria-controls` only
  while the form target is mounted. Unit + E2E added.
- **W3/R5–R9:** Active-only `aria-controls` on Plan/Accounts tabs (matching Stocks); Due handled
  toggle + QuickAdd disclosure controls render `aria-controls` only when the target exists;
  passbook details targets stay mounted hidden (desktop + mobile) so IDREFs resolve in all
  states; Ledger/Payout menu triggers point to hidden targets when closed and the open menu
  when expanded. Mobile passbook cards use a real toggle button (no nested interactive
  `role="button"`) with the Ledger link outside the button and ≥44px target. Over-limit credit
  utilization progressbars expose real `aria-valuemax`/`aria-valuenow`/`aria-valuetext`
  (percentage only) with capped fill on both accounts list and detail; reconcile rows expose
  `aria-pressed`; `/payout` labels derive from row identity, sub-split labels include row
  context, and mode/sub-split controls expose `aria-pressed`. Remaining controls meet ≥44px
  below `lg` with compact desktop (sub-split inputs, ManageTickers radios, StockTransaction
  radios/checkbox, Settings spendable checkbox, `/login` link, mobile passbook toggle).
- **W4/R10:** Reconcile difference value is `whitespace-nowrap` in a `minmax(160px,1fr)`
  auto-fit metric grid with `min-w-0` cards; OverviewHero/AccountsSnapshot figures are
  `whitespace-nowrap` with wrapping labels/containers (Overview metrics single-column under
  360px); Settings `AccountFormFields`, category inline fields, and ManageTickers add/edit
  fields render persistent visible labels tied by `for`/`id` while preserving accessible names.
- **W5/R11–R12:** Stale `resyncAll` 12→14 store counts fixed in `specs/project-spec.md`,
  `specs/README.md`, and `specs/sync-conflict-hardening.md`; malformed specs README table
  row fixed; new spec/index/state/ARCHITECTURE_MAP/DESIGN updates and DESIGN_DECISIONS
  conflict-log row added (no new DD; all fixes enforce existing decisions); version bumped to
  `0.35.2`; new `e2e/ux-quality-pass-2.spec.ts` added and existing tests extended/updated
  only for explicitly changed behavior (passbook hidden-target semantics, ManageTickers
  auto-focus, `/payout` row-identity labels, mobile passbook cursor selector). No schema,
  IDB version, migration, sync, writer, or API changes.

**Verification commands observed (2026-12-30):**

- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — **93 suites / 1213 tests passed**.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — success
  (13 routes, blank-env static export to `out/`).
- Targeted Playwright (`budget-ux`, `ux-quality-pass`, new `ux-quality-pass-2`,
  `payout-calculator`, `overview-redesign`, `accessibility-revamp`, `phase1-passbook-revamp`,
  `phase2a-typed-accounts`, `phase2b-payout-plan`, `phase3-ledger-semantics`,
  `account-archive-hide`; chromium + mobile, workers=1, retries=0) — **140/140 passed**,
  0 skips. (Initial full run: 138 passed and two `payout-calculator` label assertions failed
  for the intentional R8 row-identity label change; assertions updated and the full
  `payout-calculator` spec re-ran 10/10 green.)
- `npm run check:version` — `0.35.2` consistent across 5 files.
- `npm run check:docs` — passed (122 local links verified, 3 workspace-sibling skipped,
  migrations 001–021, DB v21, app 0.35.2).
- No SQL suites run (no schema/sync/migration/writer changes); no server left running.

**Rubric status:** R1–R12 all PASS (unit/Jest + Playwright + build/docs/version checks).
**Deviations/blockers:** None requiring product approval. `/accounts/detail` >100%
utilization ARIA is covered by Playwright (no separate detail unit test file); Due/QuickAdd
conditional disclosure IDREFs are covered by component tests plus Playwright page-wide
IDREF scans.

**Lead review & Design Checker re-audit follow-ups (2026-12-30):** Independent review found
no blockers/high issues; low/medium follow-ups were fixed: cursor-affordance E2E now targets the
actual mobile passbook toggle; remaining stale `12 pulls` count corrected to 14; passbook unit
comment corrected; CSV fallback shows `Unknown account` instead of a raw UUID; Available Balance
focus returns after Confirm/Post as well as Cancel; `+ Add Ticker` now toggles its expanded form
closed (valid `aria-expanded` semantics, with unit assertion); Overview metric grid/typography
adjusted for long values at narrow widths. Design Checker rendered re-audit verified all pass-2
fixes and returned two low findings, both fixed: legacy `/payout` sub-split disclosure +
percentage labels now include row identity; CSV column-count error masking preserves date-shaped
tokens while masking amount payloads (added unit assertions). Final Lead verification: lint
0/0, `tsc` clean, `npm test -- --runInBand` **93 suites / 1213 tests passed**, blank-env build 13
routes, check:version 0.35.2, check:docs passed, targeted Playwright pass across all 11 plan
specs (140 builder-checkpoint + isolated reruns for affected/late-timeout specs; all green,
`phase2a` isolated 18/18 after concurrent-load timeout flakes). No schema/IDB/migration/sync/
writer/API changes.
