# QuickAdd Deferred Polish Pass — Implementation Plan

**Status:** Implemented locally (2026-12-31, `v0.39.0`; Lead review + rendered Design Checker audit PASS; not pushed/deployed)
**Target version:** `0.39.0` (minor; new searchable rails + UX polish)
**Base:** `7351a00` (`v0.38.2` local QuickAdd UX pass on main `7c65dde`) → branch `feat/quickadd-ux-pass`
**Source:** Deferred non-goals from `specs/quick-add-ux-pass.md` / DD-126
**Inputs:** Scout mapping (2026-12-31) + Design Checker rendered decisions (2026-12-31)

---

## 1. Purpose

Implement the five QuickAdd items previously deferred as non-goals, following the Design Checker’s rendered recommendations:

1. **Terminology:** rename entry-surface transaction types `Outflow`/`Inflow` → `Expense`/`Income` (QuickAdd + Settings Templates); keep `Inflow`/`Outflow` for account-flow metrics.
2. **Template picker:** close the `All (N)` picker on selection, clear search, restore/reset focus, safe compact search focus/Escape, and status announcement.
3. **Template chip identity:** after rendered evaluation, keep single-line truncation (do **not** adopt two-line wrapping; it creates ragged ~60px chips/rail growth without showing materially more text at 240px) and add a masked `title` matching the accessible label; full names remain available in picker/Settings.
4. **Account/category rail search:** add a leading `Search` chip inside From/To Account and Category rails when selectable options ≥7, opening an inline searchable result panel + selection/focus/ARIA/Escape behavior.
5. **Setup-notice touch targets:** make both inline setup links ≥44px targets with atomic wrapping, exact copy/hrefs, ≥8px gap, and preserved validation focus fallback.

**Non-goals:** app-wide accounting-metric rename (`AccountsSnapshot`/Accounts/Passbook stay `Inflow`/`Outflow`/`Payments`/`Charges`), schema/IDB/migration/sync/writer/API/Supabase changes, new deps, saved-template-hint prose-link change (unless needed for a failing gate), push/offline/PWA changes.

---

## 2. Decisions & Governance

**Decisions consulted:** DD-001 (tokens), DD-002/008/115 (money/masking), DD-003 (44px/compact), DD-007 (dialog trap/focus/Escape/restore), DD-009 (AA/no opacity), DD-114–DD-116 (hideAmounts/setup guidance), DD-118 (sticky defaults/Repeat), DD-122 (mobile/template polish), DD-125 (z-order), DD-126 (QuickAdd masking/keypad/validation/geometry), DD-109 register-first protocol.

**Supersessions:** None. Design Checker recommends additive decisions:
- **DD-127** — Entry transaction-type vocabulary (`Expense`/`Income`/`Transfer`; submit `Save Expense`/`Save Income`/`Save Transfer`; Templates same) while account-flow metrics remain `Inflow`/`Outflow`.
- **DD-128** — Template picker close-on-select/focus/search/Escape/status; template chip single-line truncation retained with masked `title`, full name in picker/Settings; wrapping rejected by rendered evidence.
- **DD-129** — QuickAdd searchable account/category rails (threshold ≥7, leading Search chip, inline panel, focus/ARIA/Escape/selection).
- **DD-130** — QuickAdd setup-notice links ≥44px below `lg` / compact `lg:min-h-9`, ≥8px gap, atomic wrapping, exact copy/hrefs.
- Append conflict-log row: no supersession; deferred DD-126 items implemented without reversing DD-001–DD-126. Do not rewrite historical DD-126 deferred text; update `DESIGN.md`/feature specs with implemented behavior and link new spec.
- Update `specs/quick-add-ux-pass.md` deferred/non-goal notes to point to this pass; update `DESIGN_DECISIONS.md` conflict log; docs listed below. Bump `npm run version:bump minor` (`0.38.2 → 0.39.0`).

---

## 3. Work Items

### W1 — Transaction-type terminology alignment (DD-127)

- Add/centralize visible type labels so QuickAdd, Settings Templates, Edit (`TransactionFormFields` already `Expense`/`Income`/`Transfer`), and Ledger cannot drift: e.g. shared `TRANSACTION_TYPE_LABELS`/`getTransactionTypeLabel(type)` const (`expense → Expense`, `income → Income`, `transaction → Transfer`), `refund → Refund` in Templates handling.
- **QuickAddSheet:** `TYPE_OPTIONS` labels `Expense`, `Income`, `Transfer`; submit labels `Save Expense`, `Save Income`, `Save Transfer` (`Saving…` pending unchanged). Stored enum values `expense`/`income`/`transaction` and `entryKind: refund` unchanged; Refund remains under Expense with existing toggle/helper copy.
- **TemplatesSection:** `typeLabel()` returns `Expense`/`Income`/`Refund`/`Transfer`; modal type options `Expense`/`Income`/`Transfer` (Refund badge handling unchanged). No table/card layout change.
- **Keep untouched:** AccountsSnapshot/Accounts cards/rollups/AccountPassbookTable metrics `Inflow`/`Outflow`/`Payments`/`Charges`, passbook OUT/IN headers, aggregation/passbook math/comments, Ledger summary/type labels (already Expense/Income/Transfer).
- Update all unit/E2E selectors/copy maps using QuickAdd type/submit names (`Save Outflow` → `Save Expense`, `Save Inflow` → `Save Income`, type buttons Outflow/Inflow → Expense/Income). Do **not** change account-metric label assertions (`AccountPassbookTable.test`, phase2a, overview-redesign, etc.). Add TemplatesSection label assertions (Expense/Income badges/options) if missing.
- Docs/design: update terminology sections in DESIGN/QuickAdd/Templates specs; note entry vs account-metric distinction.

### W2 — Template picker close-on-select, focus, search, Escape, status (DD-128)

- On selecting an **item in the `All (N)` picker** (strip chip selection keeps existing behavior):
  - Apply template (existing `handleTemplateSelect` logic), close picker (`showAllTemplates=false`), clear search, reset panel list scrollTop, `aria-expanded=false`, remove `aria-controls`, unmount panel.
  - Focus handoff after commit (one-shot pattern; never focus `body`, stays in dialog trap):
    - Fixed-amount template → focus `All (N)` trigger (`data-testid="template-chip-all"`).
    - Variable-amount (`amount === null`) template → desktop/non-compact non-coarse pointer: preserve existing Amount focus for typing; compact `<md` or coarse pointer: focus `All (N)` trigger instead (avoid unexpected OS keyboard; respects DD-126).
  - Announce selection via existing polite live status region: `Selected template “<name>”.`
- Manual toggle-off closes picker, clears search, resets list scroll; keep focus on trigger.
- **Open focus:** desktop/fine pointer focuses search input (as today); compact/coarse pointer focuses picker panel container (`tabIndex={-1}`, accessible label/region, visible token focus ring) rather than search input to avoid OS keyboard; user can Tab/click search.
- **Escape:** while picker open, first Escape collapses picker, clears search, restores focus to `All (N)` and stops propagation (`preventDefault`/`stopPropagation`); second Escape closes QuickAdd per DD-007. Existing G12 test expecting Escape behavior updated to assert picker-first then second Escape closes.
- Keep search reset on every other close/open/prefill/submit/scope path.
- Tests: unit + E2E with 12 templates (picker item selection closes/unmounts, focus target fixed/variable desktop/compact, search cleared on reopen, list top, aria-controls absent, Escape first/second, status announcement, no overflow, focus inside dialog).

### W3 — Template chip full-name access (DD-128; wrapping evaluated/rejected)

- **Keep single-line truncation** (`truncate`, `max-w-[240px]`, name `max-w-[220px]`, amount `shrink-0 whitespace-nowrap`, 44px below `lg`/36px compact desktop, rail height unchanged). Do **not** switch to `line-clamp-2`/multi-line wrapping (Design Checker rendered evidence: ragged-height/vertical-chrome cost vs little extra visible text at 240px).
- Add `title` on each template chip (and picker items if missing) equal to the same composed accessible string as `aria-label`: full name + formatted/masked amount when present + broken warning when present. Never include raw amount under `hideAmounts`; `title` must match masked label.
- Full names remain available in `All (N)` picker rows (break-words) and Settings Templates.
- Tests: title equals aria-label for normal/masked/broken templates; `truncate`/max widths/height classes retained (no wrap); G12 stress long-name/min-height/no-overflow/touch/hygiene assertions pass; zero-template G1 unchanged.

### W4 — Searchable account/category rails (DD-129)

- **Threshold:** show the trigger when selectable options count **≥ 7** (`QUICK_ADD_RAIL_SEARCH_THRESHOLD = 7`): active picker accounts for From/To; categories filtered to current `form.type` for Category. Geometry fixture (4 accounts/2 expense categories) unchanged; seeded audit profile (8 active accounts, 7 expense categories) shows search for From/To/Category; Income/Transfer (2 categories) do not.
- **Trigger:** leading `Search` chip **inside the existing ChipStrip** (same `chipBase` 44px/compact desktop height, `shrink-0 snap-start`, magnifier icon `aria-hidden`, visible `Search`, accessible name `Search accounts` / `Search categories`, `data-picker-trigger="true"` / `data-testid` e.g. `from-account-search-trigger`, `to-account-search-trigger`, `category-search-trigger`). Not selected (`data-chip-selected` absent), `aria-expanded`, `aria-controls` only while open. Adds zero vertical first-paint height and no overflow; keep trigger leading but ensure validation fallback `rail.querySelector('button')` is updated to target first **option** chip (`[data-chip-option="true"]` or equivalent), not the Search trigger.
- **Panel:** inline panel immediately below the rail inside `quick-add-scroll-body` (same visual pattern as template picker; not popover/nested modal). Unique ids `quick-add-from-account-search-panel`, `quick-add-to-account-search-panel`, `quick-add-category-search-panel`; `type="search"` input with `aria-label` `Filter accounts`/`Filter categories`, placeholder `Search accounts…`/`Search categories…`; `max-h-52 overflow-y-auto overscroll-contain` result list; full-width result buttons `min-h-11 lg:min-h-9`, `break-words`, `aria-pressed={selected}`, visible selected token/check state, testids e.g. `from-account-search-item-${acc.id}`, `category-search-item-${cat.id}`. Case-insensitive trimmed substring filter over the same options; archived accounts remain excluded; categories by current type. No-match copy `No accounts match your search.` / `No categories match your search.` with `role="status"`.
- **At most one picker/search panel open at a time** (template All, From search, To search, Category search): opening one closes/clears the others; opening/closing manages `aria-expanded`/`aria-controls` with no dangling IDs.
- **Interaction/focus:**
  - Open: focus search input (explicit Search intent; OS keyboard expected/allowed), scroll panel into view inside body (reduced-motion aware; don't scroll page/body/rail horizontally). Opening trigger toggle-off closes/clears/returns focus to trigger.
  - Select result: apply the same handler as chip click (clears error/errorField/amountEditing/selectedTemplateId, updates form/sticky selection), close panel, clear query, reset list scroll, focus the selected chip in the rail after commit (`focusWithoutScroll`; `ChipStrip` auto-scroll remains).
  - Escape while panel open: prevent default/stop propagation, close panel only, clear query, restore focus to trigger; second Escape closes sheet.
  - Type switch/refund toggle/sheet close/open/prefill/scope change closes panel + clears query; if option count falls below threshold or rail empties, close/unmount.
  - Validation focus targeting: collapse search panel first so selected/first option chip is visible/focusable; fallback empty-rail/setup notice behavior unchanged; no `aria-invalid` on non-input roles.
- Tests: unit + E2E stress fixture with 12 active accounts + 12 expense categories (plus archived account) and geometry fixture with 4/2: threshold trigger visibility, search filtering/no-match, archived excluded, select updates form/sticky + closes + focus selected chip, Escape first/second, toggle close, single-open-at-a-time, trigger/panel ARIA IDREF while open/absent closed, type switch reset, validation fallback ignores Search trigger, 44px/touch, zero overflow at 320/390/1280, first-paint geometry unchanged for ≤6 option fixture.

### W5 — Setup-notice link touch targets (DD-130)

- Keep exact copy, link labels (`Add an account in Settings`, `Add categories in Settings`), hrefs (`/settings?section=accounts`, `/settings?section=categories`), notice testid, list semantics, notice container `tabIndex={-1}` + programmatic focus ring (validation fallback intact), role semantics.
- Change each `<li>` to an action row `flex flex-wrap items-center gap-x-2` with plain sentence span + link as its own atomic block control:
  `inline-flex min-h-11 lg:min-h-9 items-center rounded-md px-1 -mx-1 text-xs font-semibold text-[var(--accent-text)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-subtle)]` (max-w-full/break-words as needed). Link label wraps as a whole, no orphan `Settings`; list `space-y-2` (≥8px gap between targets).
- Notice height may rise only in missing-setup state (documented allowed; populated geometry unchanged); body scroll/sticky Save still work; zero horizontal overflow at 320/390; links ≥44×44 below `lg` and compact `lg:min-h-9`; AA/focus rings in Light/Twilight.
- Tests: unit class/href/copy/focus fallback; E2E empty setup at 320/390 bounding boxes ≥44x44, ≥8px gap, notice/scroll body no horizontal overflow, sticky Save visible, copy/hrefs unchanged, validation notice focus fallback + ring still passes.

### W6 — Tests, docs, version, new spec

- **New spec:** this file becomes `status: Implemented locally` + observed verification/rubric results after Builder. Update `specs/README.md`, `specs/project-spec.md` current release/feature/status/test counts, `specs/quick-add-ux-pass.md` deferred notes (mark items implemented by new spec; don't rewrite history), `specs/quick-add-sticky-defaults.md`, `specs/templates-and-due-suggestions.md`, `specs/retention-ux-pass.md`, `specs/ui-accessibility-onboarding.md`, `specs/ui-ux-accessibility-revamp.md` only where affected, `DESIGN.md` (QuickAdd terminology/templates/picker/chips/search/setup links; remove deferred wording), `DESIGN_DECISIONS.md` DD-127–DD-130 + conflict log, `ARCHITECTURE_MAP.md` QuickAdd row/verification/DD range, `docs/design-audit.md` QuickAdd checks, `README.md` QuickAdd/templates copy if needed, `specs/state.yaml` (`current_story`, `last_action`, counts).
- **Version:** `npm run version:bump minor` (`0.38.2 → 0.39.0`); `check:version` passes across 5 entries; `check:docs` passes.
- **No SQL/schema/IDB/migration/sync/writer/API/Supabase/dependency changes.**
- **Test updates:** update all QuickAdd/Templates/E2E label selectors listed by Scout; extend `QuickAddSheet.test.tsx`, `TemplatesSection.test.tsx`, `NumericKeypad` unaffected, new `e2e/quick-add-polish-pass.spec.ts` (or extend `quick-add-ux-pass.spec.ts` + `templates-due-suggestions.spec.ts`; prefer new spec for deferred items), keep `pure` validation/keypad/masking tests untouched. New E2E covers all W1–W5 + 320/390/1280 Light/Twilight, console errors, no horizontal overflow, touch targets/contrast where practical.

---

## 4. Binary Rubric

| ID | Requirement | Evidence |
|---|---|---|
| R1 | QuickAdd/Templates use Expense/Income/Transfer + Save Expense/Save Income/Save Transfer; no user-visible Outflow/Inflow on entry surfaces; account-flow metrics unchanged | Unit/E2E label assertions + grep; metric assertions pass |
| R2 | Template picker closes/clears on item select; focus handoff fixed/variable desktop/compact; compact open doesn't autofocus search; one-shot Escape collapses picker first; status announced; no focus loss/overflow | Unit + E2E 12-template matrix |
| R3 | Template chips remain single-line truncated with `title` matching masked aria-label (full name/amount/warning), heights/rail/overflow unchanged; wrapping explicitly deferred with rationale | Unit title/class/masking + G12 stress |
| R4 | Account/category Search trigger appears iff options≥7, leading in rail, panel filters/selects/no-match/escapes/focus/ARIA/one-open, archived excluded, geometry unchanged ≤6, zero overflow/touch pass | Unit + E2E stress/geometry |
| R5 | Setup-notice links ≥44×44 below lg / compact desktop, ≥8px gap, atomic wrapping, exact copy/hrefs, no overflow, validation notice fallback/ring preserved | Unit + E2E 320/390 empty setup |
| R6 | Existing QuickAdd contracts preserved: sticky defaults scope-key/no sensitive fields, Repeat/due/Pay/template prefills, hideAmounts/keypad/validation DD-126 behavior, explicit Save/no writes, focus trap/restore, setup guidance | Existing + updated unit/E2E green; no weakened assertions |
| R7 | Docs/register/version complete: new spec, DD-127–130 + conflict log, DESIGN/specs/index/project-spec/ARCHITECTURE_MAP/design-audit/state updated, 0.39.0 consistent, check:docs/version pass | Diff + commands |
| R8 | Regression/no scope creep: lint 0/0, tsc clean, full Jest, blank-env build/out/sw.js, targeted Playwright chromium+mobile pass; no schema/IDB/migration/sync/writer/API/Supabase/deps; Lead review + Design Checker rendered re-audit PASS | Commands + reports |

---

## 5. File Map

| Area | Files |
|---|---|
| QuickAdd core | `src/components/forms/QuickAddSheet.tsx`, `src/components/forms/QuickAddSheet.test.tsx` |
| Shared labels | `src/components/forms/TransactionFormFields.tsx` (or small shared label helper), `TemplatesSection.tsx` (+ tests) |
| E2E | new `e2e/quick-add-polish-pass.spec.ts`; label updates in existing QuickAdd/Templates/Retention/Phase/Manual-blocked specs; `templates-due-suggestions.spec.ts` G12 updates; `quick-add-ux-pass.spec.ts` labels |
| Docs/register | `specs/quick-add-polish-pass.md` (this file), `specs/quick-add-ux-pass.md`, `specs/quick-add-sticky-defaults.md`, `specs/templates-and-due-suggestions.md`, `specs/retention-ux-pass.md`, `specs/ui-accessibility-onboarding.md`, `specs/ui-ux-accessibility-revamp.md`, `specs/project-spec.md`, `specs/README.md`, `DESIGN.md`, `DESIGN_DECISIONS.md`, `ARCHITECTURE_MAP.md`, `docs/design-audit.md`, `README.md`, `specs/state.yaml` |
| Version | `src/lib/version.ts`, `package.json`, `package-lock.json`, `specs/state.yaml` via `npm run version:bump minor` |

---

## 6. Verification

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
npm run check:version
npm run check:docs
```

Targeted dev Playwright (chromium + mobile, workers=1, retries=0):

```bash
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test \
  e2e/quick-add-polish-pass.spec.ts e2e/quick-add-ux-pass.spec.ts \
  e2e/quick-add-summary.spec.ts e2e/templates-due-suggestions.spec.ts \
  e2e/templates-due-manual-blocked.spec.ts e2e/retention-ux-pass.spec.ts \
  e2e/ux-decisions-pass.spec.ts e2e/ux-quality-pass-2.spec.ts \
  e2e/accessibility-revamp.spec.ts e2e/phase1-passbook-revamp.spec.ts \
  e2e/phase2a-typed-accounts.spec.ts e2e/phase3-ledger-semantics.spec.ts \
  e2e/account-archive-hide.spec.ts e2e/overview-pay-card.spec.ts \
  e2e/overview-redesign.spec.ts e2e/cursor-affordance.spec.ts \
  --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
```

Lead gates: independent read-only review over diff; Design Checker rendered re-audit 1280×900/768×1024/390×844/320×640 Light/Twilight (seeded + 12-template/long-name + search stress + empty setup) after implementation; commit only after all R1–R8 pass. Builder: no git add/commit/push; stop servers; report files, R1–R8 status, exact commands/results/deviations.

---

## 7. Observed Verification & Rubric Results (2026-12-31)

- `npm run lint` — **0 errors / 0 warnings**
- `npx tsc --noEmit` — **clean**
- `npm test -- --runInBand` — **105 suites / 1346 tests passed**
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — **success**, 13 routes, `out/sw.js` (`expense-tracker-shell-0.39.0-2c6bff8df4495561`, 55 precached URLs)
- `npm run check:version` — **`0.39.0` consistent across 5 files**
- `npm run check:docs` — **passed** (136 local targets, 3 workspace-sibling skipped, migrations `001`–`022`, DB v22, app v0.39.0)
- `git diff --check` — **clean**
- Targeted Playwright suite (`chromium` + `mobile`, `workers=1`, `retries=0`, isolated port `3009` via scratch config because another worktree occupied `3000`; `testIgnore`-d `e2e/templates-due-manual-blocked.spec.ts` excluded — label updates verified in diff) — **219 passed / 1 pre-existing viewport-conditional skip / 0 failures** (`7.7m`)
- Rendered Design Checker audit against static `out/` across 11 captures (`1280×900`, `768×1024`, `390×844`, `320×640`, Light & Twilight; stress 12-account/12-category/12-template, compact picker region focus, no-match category search, empty setup notice, Settings Templates modal) — **PASS**, 0 document/body overflow, 0 console errors, all focus targets verified visually and programmatically. Minor non-blocking note: on `768×1024` Twilight when Category search opens below the expanded keypad, typing a no-match query keeps the input visible while the `No categories match your search.` status text sits just below the sticky footer fold (scrollable and announced via `role="status"`).
- **Rubric R1–R8:** **PASS** (R1–R8 all verified; no schema/IDB/migration/sync/writer/API/Supabase/dependency changes).
