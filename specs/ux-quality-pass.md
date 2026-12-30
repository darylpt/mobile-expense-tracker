# UX Quality Pass — Masking, Budget Editor, Accessibility & Docs

**Status:** Implemented locally at `v0.35.1` (2026-12-30) — Builder verified; Lead review/commit pending. See §7.
**Target version:** `v0.35.1` (patch: correctness, privacy, accessibility, docs truth-up; no schema/IDB/migration/sync/writer/API change)
**Base:** `c38db53` (`feat/budget-ux`, v0.35.0) → worktree branch `feat/ux-gap-pass`
**Source:** Architect + Scout source/spec review + Design Checker rendered audit (2026-12-30)
**Decisions consulted:** DD-001–DD-009, DD-101–DD-111 (no supersession; DD-112/DD-113 clarify existing decisions)

---

## 1. Scope and approval boundary

Implement only fixes that enforce already-accepted contracts or remove clear UX/accessibility
defects. No user/product decision is required for these items.

**In scope:** `hideAmounts` privacy/masking violations; BudgetEditor data-loss, hidden-input
masking, no-op guard, focus/footer geometry, partial-save refresh, copy-last-month dirty
tracking; duplicate-target precedence mismatch; ARIA tablist keyboard behavior; Ledger account
link touch targets; payout deficit mask copy; Twilight danger badge contrast; documentation
truth-up; Register clarifications DD-112/DD-113; Design Checker missing-register fallback
documentation.

**Out of scope / requires user approval (do NOT implement):**
- Changing accepted product rules or adding features (zero-override deletion/inheritance UI,
  Overview density/order DD-110/DD-111, new reports, schema/migration/sync/writer changes).
- Deploying, pushing, merging, changing live Supabase/migrations, or altering paid providers.
- Masking editable forms beyond the specific `BudgetEditor` hidden-value rule below; no new
  "show amounts" control or password-vault behavior.

---

## 2. Work packages

### W1 — `hideAmounts` masking contract (DD-002, DD-008; editable-input masking generalized in v0.36.0 DD-115)

`hideAmounts` must mask every displayed monetary amount with `****` on every surface, with
`.tabular-money` retained, labels preserved, and no clipboard/DOM leak. Apply:

1. **Settings (`src/app/settings/page.tsx`):**
   - Read `hideAmounts` from `useTransactionContext()` and pass into `AccountsSection` /
     `OrphanReviewSection` (or thread as props).
   - Mask desktop and mobile account Starting Balance values (including liability
     `Credit:` / `Owed:` labels — e.g. `Credit: ****`, `Owed: ****`), Missing Account Review
     `In`/`Out` totals and per-transaction amounts. Keep edit forms usable; pass-1
     left monetary edit inputs raw, later generalized by v0.36.0 DD-115 mask-until-focus
     for monetary inputs in account/category edit forms (non-monetary fields stay visible).
2. **CSV import preview (`src/components/forms/CsvImportPreview.tsx` + its caller in Settings):**
   - Accept/read `hideAmounts` and mask display amounts in Summary Total, opening carry-over
     balances, any preview totals/rows. Row counts/names remain visible.
3. **Portfolio summary (`src/components/summary/PortfolioSummaryCard.tsx` + `/accounts` + `/stocks`):**
   - Add `hideAmounts?: boolean` prop; pass from `useTransactionContext` on both routes.
   - Format all monetary values through the app's shared money formatting (fix `₱-...` to
     `-₱...` sign placement) and apply `.tabular-money`; mask `****` when hidden. Percentages
     may remain (consistent with existing accounts utilization behavior).
4. **Stocks (`src/app/stocks/page.tsx`, `HoldingsTable`, `TransactionLog`, `DividendLog`,
   `ManageTickers`):**
   - Destructure `hideAmounts` from `useTransactionContext` and thread to display components.
   - Mask every displayed currency/price/value (tables, cards, totals, logs, any display price
     text in ManageTickers). Keep editable form inputs usable (no new masking behavior there).
   - `Copy Summary` must produce masked text (`****` instead of amounts) when `hideAmounts` is
     on; never copy raw amounts while hidden. Keep percentages if shown, or mask consistently
     with the hidden-mode contract.
5. **Payout deficit copy (`src/components/plan/PayoutColumnCard.tsx` + `PayoutPlanBoard`):**
   - Replace literal `₱0.00` in “Deficit — savings splits clamped to ₱0.00” with
     `formatSignedPhp(0, { hideAmounts })` (or equivalent masked copy). Update the existing
     test for visible + hidden states.
6. **BudgetEditor inputs (`src/components/summary/BudgetEditor.tsx`):**
   - DD-113: When `hideAmounts` is on and a target input is not focused, do not render the raw
     target in the input's `value` or DOM text; display empty/masked placeholder (`****`).
     On focus, show the draft value for editing; on blur, mask again. Saving still uses the
     draft state. Keep numeric input semantics (`type="number"`, `inputMode="decimal"`).
     `Spent this month`, summary totals, delta, pacing/aria copy remain masked. Add tests that
     hidden inputs expose no raw target and focus reveals for editing.
7. **Tests:** extend unit tests for Settings, CsvImportPreview, PortfolioSummaryCard,
   HoldingsTable/TransactionLog/DividendLog/ManageTickers, PayoutPlanBoard, BudgetEditor; add
   targeted E2E hide-amounts checks for `/settings`, `/accounts`, `/stocks`,
   `/plan?tab=payout`, and BudgetEditor on `/` (or extend `e2e/budget-ux.spec.ts`). Ensure no
   `₱` leak in hidden-mode assertions on those surfaces.

### W2 — BudgetEditor correctness, scope save, focus & footer (DD-101, DD-103, DD-112)

1. **Both dirty scopes save (DD-112):** Editing `This month` and `Monthly default` drafts in
   the same editor session must not silently discard the non-active scope on Save. Save writes
   all dirty scope changes (deterministic order: month, then default), closes only after all
   succeed, and reports a clear combined status (e.g. counts/summary of both; no stale
   “Saved … for {month}” when only defaults changed). If no scope is dirty, keep `No budget
   changes to save.` behavior. Partial failure keeps the editor open with `role="alert"`,
   preserves unsaved drafts, and refreshes/retries safely without double-writing already
   succeeded changes. Add unit tests for both-scope save, combined status, and failure/retry.
   Update parent save handlers and existing tests accordingly.
2. **Overview no-op guard:** `openEditor` must gate on `budgetSummary.rows.length === 0` (not
   `getCategoriesByType('expense').length === 0`), and omit `Edit Budgets` when there are no
   rows. Match Plan behavior so extra/legacy categories in transactions/targets are editable.
   Add unit test with no configured expense categories + a transaction/target row.
3. **Partial save refresh:** In both Overview and Plan, if any `setBudgetTarget` write throws
   after earlier writes succeeded, still bump the budget refresh (`budgetVersion`) so the
   watchlist reflects persisted rows; keep the editor open with an error. Add test with second
   write rejecting.
4. **Copy last month dirty tracking:** Mark only rows whose copied draft differs from the
   current scope value (not every row). Untouched/unmodified rows remain eligible for pristine
   resync if props update. Add unit test.
5. **Heading focus indicator (D6):** Give `Budget Targets` heading a visible focus-visible
   replacement ring (e.g. `rounded-sm focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]`, retain `focus:outline-none` only with replacement). Verify programmatic focus from Edit/Set budget is visibly indicated (or use an equivalent visible focus treatment).
6. **Sticky footer mobile geometry (D1):** Currently `sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))]` with two-row footer overlaps editor content at 320×640/390×844 (helper copy, first inputs, last row at max scroll). Fix:
   - Align sticky offset to the actual mobile `BottomNav` height (`54px` + safe area, `md:bottom-0`) and keep clear separation.
   - Compact the mobile footer so it does not dominate the viewport; reserve bottom scroll space / padding (or equivalent scroll-margin) inside the form so every input and the last row can scroll fully above the footer at max scroll on both routes.
   - Ensure opening the editor does not leave the focused heading/first row hidden behind the footer; scroll heading/editor into view if needed respecting reduced motion.
   - Verify geometry via E2E at 320×640 and 390×844 on `/` and `/plan?tab=budgets`: helper copy not occluded at first paint; first input visible on open; scroll last input into view and assert no overlap at max scroll; footer stays above BottomNav; no horizontal overflow. Update `e2e/budget-ux.spec.ts` assertions to cover initial + max-scroll, not only one scrolled input.

### W3 — Budget target row precedence in IDB (DD-101/DD-103 alignment)

`getBudgetTarget` and `setBudgetTarget` (`src/lib/idb.ts` ~2789–2888) must select target rows
with the same precedence as `buildBudgetProgress`/`resolveBudgetTargetsForMonth`:
month override vs global scope; within scope, categoryId-linked row beats legacy name-only
row; ties use latest `updatedAt`. `setBudgetTarget` must update the winning row, not the first
match returned by getAll. Update `specs/budget-target-persistence.md` note. Add `idb.test.ts`
cases for duplicate legacy + categoryId-linked rows (both get and set; month and global).

### W4 — Accessibility & contrast (DD-001, DD-003, DD-007/009)

1. **Roving tablist keyboard navigation:** Extract or replicate the existing Stocks tab
   pattern for:
   - `/plan` tabs (`Budgets` / `Payout` / `Bills & CC`) in `src/app/plan/page.tsx`
   - `/accounts` tabs (`Accounts` / `Reconcile` / `Stocks`) in `src/app/accounts/page.tsx`
   - Payout mobile cycle tabs in `src/components/plan/PayoutPlanBoard.tsx`
   Required: `role="tab"` active `tabIndex=0`, inactive `-1`; ArrowLeft/ArrowRight (wrap) /
   ArrowHome/ArrowEnd selects and focuses next tab, preserving URL query state and firing
   selection; no extra Tab stops; keep `aria-selected`/`aria-controls`. Add component/E2E
   keyboard tests for all three surfaces.
2. **Ledger account-link touch targets (D4):** `TransactionList` `AccountLink` currently
   `min-h-6` (24px) at mobile/tablet; raise interactive target to ≥44px below `lg`
   (`min-h-11 lg:min-h-6` or equivalent with spacing ≥8px between adjacent links) while
   preserving visual density and no overflow at 320/390/768. Add/update test + E2E target
   height assertions.
3. **Twilight overdue badge contrast (D2):** Two `Overdue` badges rendered inside
   `bg-[var(--surface-subtle)]` headers (`InstallmentBillsPanel.tsx` ~543,
   `PayoutColumnCard.tsx` ~307) fail AA in Twilight (danger `#fb7185` on soft-danger over
   subtle = ~4.38:1). Fix contextually (e.g. opaque `--surface-card` badge fill with a
   danger-tinted border) or adjust the Twilight danger-soft token so contrast is ≥4.5:1 on
   the actual composite; do not regress Light or other token usages. Update `DESIGN.md` token
   table only if a token value changes. Add a computed contrast assertion/check in E2E or
   unit style test for both badges in Twilight.

### W5 — Documentation truth-up & governance

1. **README truths (verify each line against current code):**
   - Budget section: `Monthly Budget` with `Planned`/`Spent`/`Left|Over` (not Budget Watchlist
     Planned/Actual/Difference); mention `/plan?tab=budgets` shared editor.
   - `/available-balance`: not read-only; explicit Post Adjustment exists.
   - Remove claims of Settings Tab Visibility toggle (obsolete; current sections include
     `templates` etc.).
   - Static export/deploy path uses `out/`, not `.next/` (update relevant README deployment
     instructions).
   - Auto-backup exists (`AutoBackup`/`specs/auto-backup.md`); remove “There is no
     auto-backup.”
   - Check route list for `/plan`, `/stocks`, `/available-balance` accuracy.
2. **Spec/index drift:** update `specs/README.md` backup store count (now 18 stores / IDB v21)
   and live PWA/version notes to match `ARCHITECTURE_MAP.md`/project-spec current records;
   update `specs/project-spec.md` obsolete Tab Visibility references; add new spec entry.
3. **Design governance fallback:** add to `docs/design-audit.md` §0 and `AGENTS.md`
   design-governance rule: if a reviewed repo has no `DESIGN_DECISIONS.md`, Design Checker
   must produce a proposed initial register under `/tmp` (or provide full contents in its
   report) and the architect/builder commits it; do not skip governance. This mirrors the
   updated Paseo Design Checker profile.
4. **Register updates:** add `DD-112` (BudgetEditor saves all dirty scopes, combined
   success/error semantics, no silent discard) and `DD-113` (`hideAmounts` masks unfocused
   BudgetEditor target values; focus reveals for editing) to `DESIGN_DECISIONS.md` with
   rationale/source; append conflict log row for this pass. Update `DESIGN.md`,
   `specs/budget-ux-improvements.md` (notes for DD-112/113), `ARCHITECTURE_MAP.md`,
   `specs/state.yaml`, and the new spec `specs/ux-quality-pass.md` index entry.
5. **Version:** run `npm run version:bump patch` (0.35.0 → **0.35.1**) after edits; update
   recorded test counts and verification records to actual observed numbers.

---

## 3. Binary acceptance rubric

| ID | Check | Pass condition |
| --- | --- | --- |
| R1 | Settings/CSV masking | With `hideAmounts` on, `/settings` (accounts starting balances desktop+mobile, orphan review amounts) and CSV preview show no `₱` amounts, show `****`; counts/names remain. Unit + E2E assertions. |
| R2 | Portfolio/stocks masking | `/accounts` and `/stocks` Portfolio summary + holdings/logs/dividend/manage displays mask all monetary values; `Copy Summary` clipboard text masks amounts; sign formatting correct; edit inputs stay usable. Unit + E2E. |
| R3 | Payout/BudgetEditor masking | Payout deficit copy and BudgetEditor target inputs expose no raw amounts when hidden/unfocused; focusing reveals editable value; blur/hide re-masks; totals/pacing/ARIA masked. Unit + E2E. |
| R4 | Both-scope save | Editing This month + Monthly default then Save writes both scopes once, closes editor, restores focus, shows accurate combined status; zero-change path unchanged; partial failure keeps editor open/drafts, refreshes persisted targets, retry does not double-write. Unit tests. |
| R5 | Budget editor edges | Extra-category-only Overview opens editor; partial save failure refreshes targets; Copy last month marks only differing rows dirty; heading focus ring visible. Unit + E2E. |
| R6 | Sticky footer geometry | At 320×640 and 390×844 on `/` and `/plan?tab=budgets`: helper copy/first input readable on open, last input fully clears footer at max scroll, footer above BottomNav, no horizontal overflow, sticky behavior preserved. E2E geometry. |
| R7 | Target precedence | IDB `getBudgetTarget`/`setBudgetTarget` select/update categoryId-linked row over legacy duplicate, latest updatedAt tie-break, month over global; unit tests. |
| R8 | Tab keyboards | Plan, Accounts, and Payout cycle tabs support ArrowLeft/Right/Home/End, roving tabIndex, URL/selection sync, and no extra tab stops. Unit/E2E. |
| R9 | Ledger touch targets | Account links ≥44px tall below `lg` with ≥8px spacing, no overflow at 320/390/768; desktop remains compact. Tests. |
| R10 | Twilight contrast | Overdue badges on bills/payout headers achieve ≥4.5:1 computed contrast in Twilight and pass Light/Twilight contrast checks; no token regression. Test/evidence. |
| R11 | Docs truth | README/project-spec/specs README/ARCHITECTURE_MAP/DESIGN/DESIGN_DECISIONS corrected; no stale assertions from W5 remain; `npm run check:docs` passes with new links. |
| R12 | Governance & version | DD-112/DD-113 recorded; missing-register fallback documented; version 0.35.1 (or observed patch) across files; `npm run check:version` passes; no DB v21/migration/writer change; full tests/lint/tsc/build/targeted E2E pass. |

---

## 4. Verification commands (Builder + Lead)

From `/home/user/.paseo/worktrees/33zbudps/expense-ux-pass` (fresh worktree already created; `node_modules` installed):

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test e2e/budget-ux.spec.ts e2e/budget-target-persistence.spec.ts e2e/overview-redesign.spec.ts e2e/account-archive-hide.spec.ts e2e/accessibility-revamp.spec.ts e2e/phase2b-payout-plan.spec.ts e2e/phase3-ledger-semantics.spec.ts --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
npm run check:version
npm run check:docs
```

Add new targeted E2E for mask/a11y/Twilight contrast where existing specs don't cover; run
Design Checker visual audit (seeded build) after review fixes if geometry/contrast changes
settle. Run seed reset if seed/fixture behavior changes (not expected). Do not run SQL suites
unless idb/sync/migration files beyond the budget helper unexpectedly change (report if so).

---

## 5. File map (expected)

- Masking: `src/app/settings/page.tsx`, `src/components/forms/CsvImportPreview.tsx`,
  `src/components/summary/PortfolioSummaryCard.tsx`, `src/app/accounts/page.tsx`,
  `src/app/stocks/page.tsx`, `src/components/stocks/*`, `src/components/plan/PayoutColumnCard.tsx`
  + `PayoutPlanBoard.tsx`, `src/components/summary/BudgetEditor.tsx`
- Budget logic/UI: `src/components/summary/BudgetEditor.tsx`, `MonthlySummaryCard.tsx`,
  `src/app/plan/page.tsx`, `src/lib/idb.ts`, `src/lib/budgets.ts` (only if helper extraction),
  `src/app/globals.css` + `DESIGN.md` if token change
- Accessibility: `src/app/plan/page.tsx`, `src/app/accounts/page.tsx`,
  `src/components/plan/PayoutPlanBoard.tsx`, `src/components/summary/TransactionList.tsx`,
  shared tab helper/hook if extracted, relevant tests
- Docs/governance: `README.md`, `DESIGN.md`, `DESIGN_DECISIONS.md`, `ARCHITECTURE_MAP.md`,
  `AGENTS.md`, `docs/design-audit.md`, `specs/ux-quality-pass.md`, `specs/budget-ux-improvements.md`,
  `specs/budget-target-persistence.md`, `specs/project-spec.md`, `specs/README.md`,
  `specs/state.yaml`, version files
- Tests: affected Jest suites + E2E specs above and new coverage.

---

## 6. Review focus / handoff

- Builder does not commit/push/deploy; Lead owns verification, Design Checker re-review, and
  local commit. Report per-work-package status, commands/results, deviations/blockers.
- If a fix would require a product decision or contract change, stop and report rather than
  guessing; keep the accepted decisions intact.
- Watch for interactions: budget hidden-input focus/masking vs both-scope save; partial-save
  refresh vs editor draft resync; sticky footer padding vs BottomNav safe-area and desktop
  `md:bottom-0`; portfolio sign formatting vs existing tests; tab keyboard handler vs URL
  query updates and Suspense; `hideAmounts` tests must detect leaks in DOM/clipboard, not only
  visible text.

---

## 7. Builder verification record (2026-12-30)

**Rubric status:** R1–R12 all PASS locally. No schema/IDB version/migration/sync/writer/API
change; no design token values changed; no active decision reversed (DD-112/DD-113 clarify
DD-002/DD-008/DD-101/DD-103).

**Implemented work packages:**

- **W1 masking parity:** Settings accounts (desktop/mobile, including `Credit: ****` /
  `Owed: ****`), Missing Account Review totals/rows, CSV preview Total/opening balances/
  sample rows, `PortfolioSummaryCard` (+ `/accounts` and `/stocks` callers, shared
  `formatSignedPhp` sign placement), Stocks `HoldingsTable`/`TransactionLog`/`DividendLog`/
  `ManageTickers` displays + `Copy Summary` clipboard masking with usable edit inputs and
  ManageTickers display masking, payout deficit copy, and unfocused `BudgetEditor` target
  inputs (empty value + `****` placeholder, focus reveal, blur re-mask, save uses draft).
  Unit + new E2E coverage; hidden-mode assertions verify no `₱` text/DOM attributes/clipboard
  leaks.
- **W2 BudgetEditor:** Deterministic both-dirty-scope saves (month then default) through one
  parent call with combined status (`formatBudgetSaveMessage`), cross-scope validation before
  writes, partial-failure `persistedChanges` baseline so retries never double-write and both
  parents bump refresh, Overview extra-category guard (`budgetSummary.rows.length`) + omit
  Edit Budgets with no rows, differing-only `Copy last month` dirty tracking with pristine
  resync, heading visible focus ring, compact footer offset
  `bottom-[calc(54px+env(safe-area-inset-bottom)+0.5rem)] md:bottom-0`, scroll margins
  (`calc(54px+env(safe-area-inset-bottom)+8rem)`) and instant reveal scroll; strengthened
  `e2e/budget-ux.spec.ts` initial/open, bottom-aligned and page-max-scroll geometry at
  320×640/390×844 on `/` and `/plan?tab=budgets`.
- **W3 IDB precedence:** `selectBudgetTargetForScope` shared from `src/lib/budgets.ts`;
  `getBudgetTarget`/`setBudgetTarget` select/update the winning month/global row with
  categoryId-linked > legacy name and latest `updatedAt` tie-break; tests for both scopes
  and duplicates; `specs/budget-target-persistence.md` note.
- **W4 accessibility/contrast:** Shared `src/lib/roving-tablist.ts`; Plan/Accounts/Payout
  mobile cycle tabs roving `tabIndex`, ArrowLeft/Right wrap, Home/End, focus, URL/selection
  sync and `aria-controls`; Ledger `AccountLink` `min-h-11 lg:min-h-6` with `gap-x-2`
  spacing; Twilight `Overdue` badges on bills/payout headers use opaque
  `--surface-card` fill + danger border (computed ≥4.5:1 in E2E; no token change).
- **W5 docs/governance/version:** README truth-up (Monthly Budget/BudgetEditor,
  available-balance not read-only, Tab Visibility removed, static export `out/`, auto-backup
  exists, route list), project-spec stale Tab Visibility/read-only/test tables updated,
  specs index new entry + 18-store/v21 and live-version notes, `DESIGN_DECISIONS.md`
  DD-112/DD-113 + conflict log, DESIGN/budget-spec/persistence notes, `ARCHITECTURE_MAP.md`,
  `specs/state.yaml`, `docs/design-audit.md` §0 + `AGENTS.md` missing-register fallback;
  `npm run version:bump patch` → `0.35.1`.

**Lead review follow-ups (2026-12-30):** Independent read-only review found two medium
edge cases, both fixed and covered: partial-save retry keeps baseline-override rows out of
pristine resync so stale/empty target refresh cannot revert persisted drafts; BudgetEditor
clears focus-mask state on submit/hide toggle so Enter-submit + failed save cannot leave a
focused value exposed while unfocused. Low fixes: CSV parse-error messages mask numeric/
currency tokens under `hideAmounts`; Ledger wrapped AccountFlow uses `gap-y-2` (≥8px);
Payout cycle panels carry `role="tabpanel"`/`aria-labelledby`; masked BudgetEditor inputs
drop the unconditional `pl-8` gutter; README status/integration claims truth-up.
Design Checker rendered re-audit verdict: **PASS** (all prior findings fixed; 36-cell route/
theme smoke had zero console/network/overflow/contrast failures; no supersessions). Final
Lead verification: `npm run lint` clean, `npx tsc --noEmit` clean, `npm test -- --runInBand`
**92 suites / 1197 tests passed**, blank-env build 13 routes, affected Playwright re-run
green, `check:version` 0.35.1, `check:docs` passed. No IDs/migrations/sync/writer changes.

**Deviation/clarification (no product decision needed):** the sticky footer includes a
`0.5rem` separation above the 54px BottomNav + safe-area offset (the nav also has a 1px
border), and the reveal scroll temporarily disables CSS smooth scrolling so focus lands
immediately and clear of the footer; both satisfy the plan's aligned-offset/geometry
requirements.

**Verification commands observed (2026-12-30):**

- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — **92 suites / 1197 tests passed**.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — success
  (13 routes, blank-env static export to `out/`).
- Targeted Playwright (`budget-ux`, `budget-target-persistence`, `overview-redesign`,
  `account-archive-hide`, `accessibility-revamp`, `phase2b-payout-plan`,
  `phase3-ledger-semantics`, new `ux-quality-pass`; chromium + mobile, workers=1, retries=0)
  — **88/88 passed**, 0 skips.
- `npm run check:version` — `0.35.1` consistent across 5 files.
- `npm run check:docs` — passed (121 local links verified, 3 workspace-sibling skipped,
  migrations 001–021, DB v21, app 0.35.1).
- No SQL suites run (no idb/sync/migration files beyond the budget helper/precedence change);
  no seed reset needed (seed fixture unchanged); no long-running server left running.
