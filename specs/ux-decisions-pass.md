# UX Decisions Pass — Persisted Hide-Amounts & Mask-Until-Focus Inputs

**Status:** Implemented locally at `v0.36.0` (2026-12-30) — Builder verified; Lead review/commit pending (see §8)
**Target version:** `v0.36.0` (minor UX behavior feature; no schema/IDB version/migration/sync/writer/API change)
**Base:** `d0745f6` (`feat/ux-gap-pass-2`, v0.35.2) → worktree branch `feat/ux-gap-pass-3`
**Decisions:** new DD-114 (device-local hideAmounts persistence) and DD-115 (mask unfocused monetary inputs app-wide) in `DESIGN_DECISIONS.md`

---

## 1. Purpose & scope

Implement the two architect-decided items:

1. **Persist the `hideAmounts` viewing preference device-locally** instead of resetting to
   visible on every reload.
2. **Generalize DD-113 mask-until-focus** to all editable monetary inputs across the app, so
   prefilled/retained values are not exposed while unfocused when `hideAmounts` is on.

**In scope:** local preference persistence + UI input display-masking only. **Out of scope:**
new fields/stores/migrations/sync changes, cloud-synced privacy preference, full masking of
non-monetary fields or static currency hints, changing calculations/validation/save payloads.
Preserve all active decisions (tokens, no raw palette, no wrapper opacity, `.tabular-money`,
no-wrap figures, 44px below `lg`, focus/ARIA, locked Overview order, scope/generation fences,
static-export safety, zero silent writes).

---

## 2. W1 — Persist `hideAmounts` device-locally (DD-114)

- File: `src/context/TransactionContext.tsx` (state/toggle around lines 178–179, provider value
  around 511–514). Use a dedicated localStorage key (e.g. `expense_tracker_hide_amounts_v1`),
  document the key in code/docs. **Device-local only; never sync to Supabase or per-user
  records.**
- Behavior:
  - Missing/corrupt/storage-unavailable -> safe fallback `false`, app still loads; wrap
    localStorage access in try/catch.
  - Restore the saved preference after mount without hydration mismatch (state starts `false`
    for SSR/hydration; restore via layout effect or equivalent so it applies before paint
    where practical; no React hydration warnings). Keep default state visible on first-ever
    load.
  - `toggleHideAmounts` persists the next value (`true`/`false`); persists across reload,
    route changes, month changes, and auth scope transitions (privacy preference remains
    device-level; never leak data or alter scope fences).
  - Optionally listen to `storage` events to stay consistent across tabs; if implemented, clean
    up on unmount; otherwise not required.
- Tests:
  - Unit tests for `TransactionProvider`/`useTransactionContext` persistence: initial default
    false; toggle writes localStorage; remount with stored `true` restores hidden; stored
    false/missing/corrupt/key throwing falls back false safely; no sync/IDB behavior changes.
  - E2E: toggle hide amounts on `/` -> reload -> hidden persists; toggle off -> reload -> visible
    again; verify at least `/`, `/accounts`, `/plan?tab=budgets` in Chromium + mobile/320.
    Existing tests that assume hidden state resets between page loads/tests must isolate
    localStorage as needed (do not weaken coverage).

---

## 3. W2 — Mask-until-focus for all monetary inputs (DD-115)

Generalize DD-113: when `hideAmounts` is on, **every editable monetary input** must not render
its raw draft value while unfocused. Inputs remain fully editable; focus reveals the raw
value; blur re-masks; parent state/save payloads/validation stay unchanged.

**Required input behavior (reusable helper/component preferred):**
- Unfocused + `hideAmounts`: rendered input value is empty (`''`) with placeholder `****` (and no
  raw amount in DOM `value` attributes/innerHTML/aria text). Do not leak via formatted
  leading/trailing amount suffix or title/aria-label; currency prefix is hidden
  (aligned with DESIGN.md/DD-115 and DD-126 QuickAdd active-editing clarification;
  prefer hiding numeric value only; avoid literal amount copy).
- Focused: shows the actual draft value with normal placeholder/suffix for editing.
- Blur: re-masks to empty/`****`.
- When `hideAmounts` toggles on while any field is focused, clear its revealed state/mask (via
  effect or derived focus tracking); toggling off restores normal rendering.
- Disabled/readonly inputs still mask when unfocused.
- `aria-label`/`<label for>` associations remain intact; errors/validation must not echo
  hidden raw amounts. `type="number"`, `min/max/step/inputMode` semantics preserved where
  possible (raw value/ephemeral state remains in parent; on focused reveal show raw draft).
- Implement once (e.g. extend shared `Input` with an opt-in masked mode and/or a small
  wrapper/hook for raw `<input>`/`CurrencyInput` controls); do not duplicate fragile logic per
  form. Prefer applying to all monetary fields via `hideAmounts` from context/props already
  threaded where available.

**Surfaces to audit/apply (non-exhaustive; verify with grep for number/currency inputs):**
- `QuickAddSheet`: amount input, transfer fee amount/custom input, any inline keypad amount
  fields; existing keypad evaluation/transfer preview already masked. QuickAdd template
  amount chips if they are editable/prefilled displays should not expose amounts outside the
  active input (review).
- `TransactionFormFields` / `EditTransactionModal`: amount, transfer fee amount; preserve
  validation/error behavior.
- `BudgetEditor`: already DD-113 masked; keep behavior consistent (refactor to shared helper
  if practical, no regression).
- `ReconcileDrawer` + `/available-balance`: current balance / `CurrencyInput` fields, sub-split
  amount inputs (cash denomination counts are counts, not monetary amounts — leave counts
  usable; review total displays already masked). Post Adjustment amount inputs if any.
- `InstallmentBillModal`: total amount, monthly/amount fields (terms count is not monetary).
- `StockTransactionForm`: price/share-price/fees/amount monetary fields; `Shares` quantity
  stays usable/visible (not a peso amount). Existing computed total already masked.
- `DividendLog`: edit rate/fee (monetary); qty stays visible.
- `ManageTickers`: price/current-price inputs where editable; ticker/name remain visible.
- Settings `AccountFormFields`: Starting balance / Starting Amount Owed / Credit Limit
  monetary inputs; Statement Day/Payment Due Day/Rollup Group remain visible.
- Legacy `/payout`: Total amount; row amount inputs in amount mode (percentage inputs are
  percentages, not peso amounts; sub-split `%` inputs remain visible). Keep output displays
  masked per pass 2.
- Templates editor (`TemplatesSection`/template modals) and `PayoutPlanEditorModal` /
  `InstallmentBillsPanel` / any payout-plan amount inputs: audit all monetary fields and
  mask unfocused previews/inputs; keep non-monetary fields (names, dates, counts, percentages)
  visible.
- Any other editable peso inputs found by auditing `src/**/*.tsx` (`Input`, `CurrencyInput`,
  `type="number"`). Do not mask non-monetary fields/dates/quantities or static currency labels
  unrelated to entered values.

**Tests:**
- Unit tests for the shared mask helper/Input + representative forms: unfocused hidden input
  has empty value/`****` placeholder/no raw in DOM; focus reveals raw; change updates state;
  blur re-masks; save uses raw draft; hideAmounts toggle clears focus reveal; accessible
  labels/roles survive.
- Update existing pass-1/pass-2 tests that explicitly asserted hidden-mode editable inputs
  stayed raw (e.g. BudgetEditor is already masked; `/payout`/QuickAdd/Stock/Installment tests
  may assert raw values while hidden) to assert the new mask-until-focus behavior instead;
  keep legitimate "buttons/focus reveal still allow editing" assertions.
- E2E: hideAmounts on representative forms (QuickAdd amount + fee, EditTransactionModal
  amount, Reconcile current, Available Balance current/sub-split amount, Installment total,
  Stock amount/price, Payout total + amount row, Settings starting balance/credit limit):
  unfocused fields display `****`/empty (no raw value in value/DOM), focus reveals raw,
  blur re-masks, editing + save persists raw values correctly. Verify no `₱`+raw leaks in
  `innerHTML`/attributes; no overflow at 320/390; Light/Twilight spot-check.

---

## 4. Docs, register, version

- Add `DD-114` ("`hideAmounts` persists as device-local viewing preference") and `DD-115`
  ("Mask-until-focus for all monetary inputs") to `DESIGN_DECISIONS.md` with scope, decision,
  rationale, source; append conflict-log row (no supersession of earlier decisions; DD-113
  generalized).
- Update `DESIGN.md` (masking persistence + editable input behavior), `specs/project-spec.md`
  (version/behavior notes), new spec `specs/ux-decisions-pass.md`, `specs/README.md` index,
  `specs/state.yaml`, `ARCHITECTURE_MAP.md` (verification counts/context), any existing
  specs/tests that claimed editable inputs stay raw under hidden mode (e.g. `ux-quality-pass*.md`
  notes, README if it describes hide amounts). Run `npm run version:bump minor` (0.35.2 →
  0.36.0); update test count records to observed final numbers.
- Preserve docs links; run `npm run check:docs` and `npm run check:version`.

---

## 5. Binary acceptance rubric

| ID | Check | Pass condition |
| --- | --- | --- |
| R1 | Persistence default/restore | Missing/corrupt/storage-unavailable -> `false` safe; stored `true` restores after mount without hydration warning; toggle persists true/false across reload; device-local only (no sync/IDB writes). Unit + E2E. |
| R2 | Persistence scope stability | Preference survives route/month changes and auth/scope transitions without leaking data or breaking scope fences; E2E reload behavior on `/` and `/plan?tab=budgets`. |
| R3 | Masked unfocused inputs | With `hideAmounts` on, audited monetary inputs render empty/`****` when unfocused with no raw value in DOM/attributes/aria; no raw currency leaks. Unit + E2E across representative forms. |
| R4 | Focus/blur/edit | Focusing reveals raw draft; editing updates parent state; blur re-masks; saving persists raw values (not `****`/empty); hideAmounts toggled on clears focus reveal. Unit + E2E. |
| R5 | Non-monetary untouched | Names, dates, quantities/shares, terms, percentages (except peso amounts), checkboxes, selects remain visible/usable; validation/error behavior unchanged. Tests. |
| R6 | Coverage completeness | Audit list in W2 checked; all monetary input surfaces either masked through shared helper or explicitly documented as non-monetary/excluded; no form regression (QuickAdd/Edit/Reconcile/AvailableBalance/Installment/Stock/Dividend/ManageTickers/Settings/Payout/Templates/PayoutPlan). Unit/E2E. |
| R7 | Accessibility/layout | Labels/aria names preserved; focus rings/keyboard unchanged; no overflow/regression at 320/390/768/1280 Light/Twilight; masked placeholders align/styled with tokens; no raw palette/opacity violations. E2E/Design Checker. |
| R8 | Docs/version/regression | DD-114/DD-115 + docs/spec/index/state/map updated; 0.36.0 consistent; lint/tsc/Jest/build/check:docs/check:version + targeted Playwright pass; no schema/IDB/migration/sync/writer/API change; no weakened tests. |

---

## 6. Verification commands

From `/home/user/.paseo/worktrees/33zbudps/expense-ux-pass3`:

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test e2e/budget-ux.spec.ts e2e/ux-quality-pass.spec.ts e2e/ux-quality-pass-2.spec.ts e2e/quick-add-summary.spec.ts e2e/phase2b-payout-plan.spec.ts e2e/phase3-ledger-semantics.spec.ts e2e/accessibility-revamp.spec.ts e2e/overview-redesign.spec.ts e2e/phase2a-typed-accounts.spec.ts e2e/payout-calculator.spec.ts --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
npm run check:version
npm run check:docs
```

Run Design Checker re-audit after review fixes; stop any server/processes before finishing.
No SQL suites needed (no schema/sync/migration/writer change).

---

## 7. Handoff

- Builder implements W1–W2/R1–R8, runs verification, reports files changed, rubric status,
  commands/results, deviations. Builder does not commit/push/deploy.
- Lead owns independent review, Design Checker re-audit, and local commit.

---

## 8. Observed implementation & verification (Builder, 2026-12-30)

**Implementation summary (W1/W2 and R1–R8 implemented):**
- **W1 / DD-114:** `TransactionContext` persists `hideAmounts` only in
  `localStorage['expense_tracker_hide_amounts_v1']` (`'true'`/`'false'`, default
  visible) via `HIDE_AMOUNTS_STORAGE_KEY`; initial state `false` for SSR/hydration
  parity, restored after mount with an isomorphic layout effect; missing/corrupt
  values and throwing storage safely fall back to `false`; toggling writes the
  next value and keeps working in memory if writes throw. No IndexedDB,
  Supabase, sync, schema, writer, or API change; device-level preference survives
  reloads, route/month changes, and scope transitions.
- **W2 / DD-115:** Shared `useMaskUntilFocus` hook + `Input` opt-in `masked`
  mode + `MaskedInput` wrapper implement mask-until-focus once and are applied to
  all audited monetary fields: QuickAdd amount/fee, `TransactionFormFields` and
  `EditTransactionModal` amount/fee, `BudgetEditor` (refactored to shared masked
  `Input`, preserving submit-failure masking), `ReconcileDrawer` current balance,
  Available Balance current balance and sub-split amounts, `InstallmentBillModal`
  total/monthly, `StockTransactionForm` amount/price/fees, `DividendForm` +
  `DividendLog` rate/fee, `TransactionLog` price/fees, Settings
  `AccountFormFields` starting balance/owed and credit limit, legacy `/payout`
  Total and amount-mode row values, Templates editor default/fee amounts, and
  `PayoutPlanEditorModal` income/allocation amounts. Non-monetary fields remain
  visible (names, dates, share quantities/qty/shares received, terms/day counts,
  payout/savings percentages, custom ratios, cash denomination counts/static
  labels, checkboxes/selects); `ManageTickers` has no editable price input (its
  displayed price is already masked). Unfocused hidden fields render empty value
  + `****` placeholder with hidden currency prefix and no raw amount in DOM
  value/attributes/aria/title; focus reveals raw draft, blur re-masks, toggling
  hidden mode clears reveals, disabled/readonly fields mask unfocused, and parent
  drafts/validation/save use raw values. Native `required` is suppressed while
  masked with `aria-required` preserved so custom form validation sees the raw
  draft; `type`, `min/max/step`, `inputMode`, labels/aria names, and focus rings
  are preserved. Existing unit/E2E tests that asserted hidden-mode editable
  inputs remained raw were updated to mask-until-focus assertions.
- **Docs/register/version:** DD-114 and DD-115 plus conflict-log row added to
  `DESIGN_DECISIONS.md`; `DESIGN.md`, `docs/design-audit.md`, `specs/project-spec.md`,
  `specs/README.md`, `specs/state.yaml`, `ARCHITECTURE_MAP.md`, `README.md`, and
  pass-1/pass-2 spec notes aligned; version bumped `0.35.2 → 0.36.0`.

**Verification commands observed (2026-12-30):**
- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — **94 suites / 1232 tests passed**.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` —
  success (13 routes, blank-env static export to `out/`).
- Targeted Playwright (`budget-ux`, `ux-quality-pass`, `ux-quality-pass-2`,
  `quick-add-summary`, `phase2b-payout-plan`, `phase3-ledger-semantics`,
  `accessibility-revamp`, `overview-redesign`, `phase2a-typed-accounts`,
  `payout-calculator`, plus new `ux-decisions-pass`; chromium + mobile, workers=1,
  retries=0) — **153 passed / 1 skipped** (the pre-existing viewport-conditional
  skip in `quick-add-summary`; 0 failures).
- `npm run check:version` — `0.36.0` consistent across 5 files.
- `npm run check:docs` — passed (see `ARCHITECTURE_MAP.md` for recorded link
  count; migrations 001–021, DB v21, app 0.36.0).
- No SQL suites needed (no schema/sync/migration/writer/API changes); no
  server/process left running.

**Rubric status:** R1–R8 PASS (W1/W2 implemented; unit + E2E + build/docs/version
verified). **Deviations/blockers:** None requiring product approval. Native
`required` suppression while masked (with `aria-required` preserved until focus
reveal) was added so hidden-mode form submission is not blocked by empty masked
DOM values before custom validation reads raw drafts.
