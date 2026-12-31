# QuickAdd UX Pass — Implementation Plan

**Status:** Implemented locally (Builder); Lead owns final verification/review/commit
**Target version:** `0.38.2` (patch; bug fixes + targeted UX/accessibility improvements)
**Base:** `7c65dde` (`v0.38.1` merged main) → branch `feat/quickadd-ux-pass`
**Source:** Design Checker QuickAdd review (2026-12-31) on `v0.38.1`
**Scout:** Reconnaissance completed 2026-12-31 (QuickAdd + tests/contracts mapped)

---

## 1. Purpose

Fix the QuickAdd UX/accessibility defects found in the Design Checker review without changing transaction semantics, persistence contracts, schema, sync, or release scope:

1. `hideAmounts` + custom keypad entry gives no visible feedback (amount stays `****`; currency prefix remains visible; Repeat prefill auto-reveals raw amount on open).
2. Mobile first paint is dominated by an open keypad/templates/refund, hiding required Account/Category controls; at 320×640 the keypad is clipped; text-input autofocus while the custom keypad is open risks a double OS keyboard on real phones.
3. Validation errors appear only in the sticky footer; the invalid control is not scrolled/focused/linked (`aria-invalid`/`aria-describedby`).
4. Keypad disclosure exposes `aria-expanded` without `aria-controls`/target id.

Keep: explicit Save / no silent writes, raw drafts & validation/save payloads, non-monetary sticky persistence (DD-118), templates/due/Pay/Repeat prefills/safeguards, tokens-only, AA contrast, 44px below `lg` / compact desktop, no raw palette/opacity, DD-115 masking and computed-preview masking, modal focus trap/restore/body scroll lock, zero horizontal overflow.

**Non-goals / deferred:** Outflow/Inflow label rename, template picker close-on-select redesign, template chip wrapping, account/category rail search, any schema/IDB/migration/sync/writer/API/Supabase change, push/offline/PWA changes. *(Deferred QuickAdd items implemented in `v0.39.0`: terminology, picker close/focus/Escape/status, chip single-line title, rail search, setup-link touch targets — see [`quick-add-polish-pass.md`](quick-add-polish-pass.md), DD-127–DD-130.)*

---

## 2. Decisions & Governance

**Decisions consulted:** DD-001 (tokens), DD-002 (money/masking typography), DD-003 (44px/compact), DD-007 (shared dialog focus/trap/restore), DD-008 (hide-amounts), DD-009 (AA/no opacity), DD-114 (`hideAmounts` device-local), DD-115 (mask-until-focus, hides currency prefix), DD-116 (setup guidance), DD-118 (sticky defaults + Repeat), DD-122 (mobile/template polish), DD-125 (z-index/install hint below QuickAdd), DD-109 register-first protocol.

**Supersession:** None. Findings confirm DD-115’s currency-prefix rule and clarify active keypad editing / prefilled amount initial focus / validation focus / mobile keypad behavior. Add **DD-126 — QuickAdd active-editing masking, mobile keypad focus, validation targeting, and disclosure ARIA** as an additive clarification/extension of DD-115/DD-007/DD-118/DD-116; add conflict-log row with “no supersession.” Do not reverse any accepted decision.

**Stale/spec wording to reconcile:**
- `specs/quick-add-sticky-defaults.md` currently says initial focus is always the amount input — rewrite for the new context-dependent focus rule.
- `specs/ux-decisions-pass.md` notes prefix “may hide or remain” — align with DD-115/DESIGN.md “hides currency prefix”.
- `specs/ui-accessibility-onboarding.md` / `specs/ui-ux-accessibility-revamp.md` B1 QuickAdd accessibility — refine initial focus/validation/keypad contract.
- `specs/retention-ux-pass.md` Repeat note — clarify hideAmounts prefilled amount not auto-revealed.
- `specs/templates-and-due-suggestions.md` — note template strip unchanged; picker behavior unchanged unless implemented (non-goal).
- `docs/design-audit.md` §0/§5 — add QuickAdd active-edit/prefix/mobile hierarchy/validation checks.

---

## 3. Work Items

### W1 — Active editing session & masking coherence (DD-115 clarification)

**Goal:** A user actively entering an amount via the custom keypad can see and verify the amount, while privacy masking remains intact outside active editing.

- Introduce an `amountEditing` (or equivalent) editing-session state spanning the **Amount card + keypad** group:
  - Starts when the user interacts with the keypad (digits, operators, decimal, backspace, equals, Done) or when the native Amount input receives pointer/keyboard interaction/focus.
  - Reveals the raw Amount draft (and the `₱` prefix) while active; raw draft still lives in existing `form.amount` (no new storage).
  - Ends and re-masks on: keypad `Done`, collapsing/hiding the keypad, closing QuickAdd, focus moving outside the Amount+keypad group (e.g., templates/account/category/date/note/footer), or toggling `hideAmounts` on.
  - Keep fee inputs on `MaskedInput` focus/blur behavior; do not reveal fee previews.
- **Hides currency prefix while masked:** render the QuickAdd `₱` prefix only while the amount is actually revealed; remove/hide it when masked (`hideAmounts && !amountEditing`). `MaskedInput` keeps its existing mask/placeholder behavior.
- **Keep computed preview masked:** the inline keypad evaluation preview stays `= ****` under `hideAmounts` per DESIGN.md / DD-115 / existing `ux-quality-pass-2` tests. The raw draft is visible in the Amount field while actively editing; pressing `=` still replaces the expression with the numeric result, which is visible while editing.
- **Initial focus under `hideAmounts`:** when `hideAmounts` is on, do **not** autofocus the Amount input (post-review clarification: applies to empty or prefilled Repeat/template/due amounts); keep the amount masked until the user deliberately focuses/edits or uses the keypad. Focus the dialog container/heading (inside the trap) instead.
- Preserve desktop empty-amount initial focus on the Amount input when `hideAmounts` is off and the layout is not compact/touch (existing tests/behavior).
- Add unit/E2E coverage for: keypad entry under hideAmounts reveals while active and re-masks on Done/Hide/outside blur/close; prefix absent while masked and present while active; preview remains `= ****`; Repeat prefill stays masked on open; `hideAmounts` toggled on clears an active reveal.

### W2 — Mobile first paint, default keypad, and native/custom keyboard mutual exclusion

**Goal:** Required controls are discoverable on first paint at 390×844 and 320×640, the keypad is not clipped when opened, and a real phone does not get both the OS keyboard and custom keypad.

- **Compact layout definition:** bottom-sheet/compact layout (`max-width: 767px`) — default the custom keypad **collapsed** on open/prefill transition (toggle label shows `Keypad`); expand/custom keypad stays available in one tap. Tablet/desktop (`md+`) keeps the existing expanded-by-default keypad behavior. Compute deterministically on open; SSR-safe (initial state/true fallback for jsdom/desktop defaults).
- **No initial OS keyboard on compact/touch:** on compact layout or coarse-pointer/touch (`(pointer: coarse)`), do **not** autofocus the editable Amount input on open/prefill; focus the dialog container/heading (inside the focus trap, no visible keyboard). Desktop pointer/keyboard keeps Amount autofocus when `hideAmounts` is off.
- **Mutually exclusive keyboards:**
  - When the custom keypad is open and the user focuses/taps the native Amount input on compact/touch, collapse the custom keypad (native keyboard only). On desktop physical keyboard, both remain usable as today.
  - When the user opens the custom keypad via the `Keypad` toggle on compact/touch, blur the Amount input (dismiss OS keyboard) and expand the custom keypad; do not immediately reveal a masked prefilled amount until keypad interaction begins (W1).
- **Keypad visibility/scroll:** when the keypad is opened, scroll it (and the Amount card) fully into view inside `quick-add-scroll-body`, respecting `prefers-reduced-motion`; never scroll the page/body behind the dialog or alter horizontal chip scroll. When collapsed, the keypad is not mounted.
- **Compact spacing:** tighten compact `<md` body vertical rhythm (`space-y-3` / compact padding, keeping desktop unchanged) so (measured on a default open with sticky defaults cleared and no due banner/setup notice/templates, which can push content lower):
  - **390×844** default open: Amount, **From Account rail, and Category rail** are visible without scrolling; sticky footer/Save remains visible; zero horizontal overflow; keypad collapsed.
  - **320×640** default open: Amount and **From Account rail** are fully visible; **Category heading/rail begins within the scroll body viewport** (one short scroll reveals full rail); keypad collapsed and never clipped while hidden; after tapping `Keypad`, the opened keypad is fully visible/unclipped (scrolled into view) with zero horizontal overflow.
  - Keep sticky footer `Save` visible; body scroll still reaches Note/Save-as-template with footer clearance.
- Preserve existing mobile tests' flows (they open QuickAdd and fill fields by role/label). Update only tests that explicitly assumed expanded keypad/amount autofocus on mobile.

### W3 — Validation targeting, focus, and ARIA wiring

**Goal:** When Save fails client-side validation, the user is taken to the control that needs fixing, with the error associated to it.

- Provide field-aware validation without changing messages: add a structured helper (e.g. `validateTransactionFormWithField` returning `{ message, field }`) used by `QuickAddSheet`; keep `validateTransactionForm` signature/messages for `EditTransactionModal` and existing callers. Fields map from existing messages: `amount`, `date`, `category`, `fromAccount`, `toAccount`, `refundToAccount`, `feeAmount`/fee controls, `bothAccounts`/`sameAccount` (focus From or To as appropriate).
- Keep validation error text/format unchanged; give the footer error element `id="quick-add-error"`. Set `aria-describedby="quick-add-error"` and `aria-invalid` where semantically valid on errored monetary/text inputs (Amount/Date/Fee) and `aria-describedby` on errored chip group/rail/control. Do not add invalid ARIA to non-input roles.
- On client-side submit validation failure only (not neutral due/source guidance, not prefill errors, not async save errors): scroll the invalid target into view inside `quick-add-scroll-body` (reduced-motion aware) and focus it:
  - Amount/date/fee → respective input.
  - Category/From/To → selected/first chip in that rail; if the rail is empty (missing setup), focus the setup notice link/group container with `tabIndex={-1}`.
  - Same-account → To Account rail; both-accounts → From Account rail.
  - Account for footer growth (scroll after error render, e.g. rAF/effect) so target is not hidden behind footer; focus remains inside dialog trap.
  - Avoid forcing native OS keyboard open when focusing a rail; focusing Amount on compact may open native keyboard (expected — custom keypad should collapse).
- Preserve `role="alert"` live announcement for errors and `role="status"` neutral guidance. Add unit + E2E assertions for focus/scroll/aria link and neutral guidance not stealing focus.

### W4 — Keypad disclosure ARIA & minor visual hierarchy

- Add `id="quick-add-keypad"` to the keypad wrapper; set `aria-controls={showKeypad ? 'quick-add-keypad' : undefined}` on the toggle (matching Save-as-template/All pattern; no dangling IDREF). Add unit assertion and include in existing `expectValidAriaControls` style E2E checks.
- **Low-risk polish:** de-emphasize the keypad `Done` button from primary purple (`--accent-primary`) to neutral operator styling so the sticky footer Submit remains the only primary action; keep visible text/accessibility name `Done` and all keypad behavior/tests. No label changes in this pass (Outflow/Inflow rename completed in `v0.39.0`, DD-127).
- **Templates picker, long chips, account/category scale:** keep current behavior (deferred); do not alter template/sticky contracts in this pass.

### W5 — Tests, docs, governance, version

- **Unit/component (`QuickAddSheet.test.tsx`, `NumericKeypad.test.tsx`, `TransactionFormFields` tests as needed):**
  - Update existing hideAmounts/prefill initial-focus assertions to the new contract (masked prefilled amount; focus non-input); keep desktop empty-amount initial-focus assertion.
  - Add keypad active-edit reveal/remask/prefix-hidden/preview-masked/hideAmounts-toggle tests; mobile/compact keypad default + toggle/focus mutual exclusion tests (mock `matchMedia`/viewport in jsdom carefully, preserving default desktop behavior); keypad scroll-in-view behavior; validation field mapping/focus/aria tests for every validation field; keypad primitive wrapper tests for `aria-controls`/Done class; template picker unchanged tests.
  - Preserve all existing sticky-default, Repeat, due, archive/setup, fee/refund, template, masking, explicit-save, focus-trap/restore tests; do not weaken assertions.
- **E2E:** add `e2e/quick-add-ux-pass.spec.ts` (run chromium + mobile; use existing seed/open helpers or Header `+ Add` trigger as appropriate) covering:
  - 390×844 / 320×640 first-paint geometry (default keypad collapsed, Amount/From/Category targets per W2, no overflow, sticky Save visible, zero console errors), keypad expand fully visible/unclipped, amount focus collapses custom pad, desktop 1280×900 initial focus/keypad preserved.
  - `hideAmounts`: Repeat prefill masked on open, prefix absent while masked, keypad typing reveals raw amount only during active editing and re-masks on Done/Hide/outside/close, preview stays `= ****`, fee/template masking intact.
  - Validation: amount/category/from/to errors focus/scroll target and expose `aria-controls`/`aria-describedby`/`aria-invalid`/alert; neutral guidance no focus steal; Light/Twilight contrast/overflow at 320/390/1280.
  - Keypad toggle `aria-controls` IDREF resolves while open and absent when closed; touch targets unchanged.
  - Update affected existing specs only where initial focus/ARIA contract intentionally changes (`e2e/accessibility-revamp.spec.ts` desktop amount focus should stay; mobile expectations if any).
- **Docs/governance:** new spec this file (final “Implemented locally” + observed verification), `DESIGN_DECISIONS.md` DD-126 + conflict log, `DESIGN.md` QuickAdd/masking/mobile section, `specs/quick-add-sticky-defaults.md`, `specs/ux-decisions-pass.md` prefix clarification, `specs/ui-accessibility-onboarding.md`, `specs/ui-ux-accessibility-revamp.md`, `specs/retention-ux-pass.md`, `specs/project-spec.md`, `specs/README.md` index/row, `ARCHITECTURE_MAP.md`, `docs/design-audit.md`, `specs/state.yaml`, and any stale QuickAdd doc lines found by grep. Bump version with `npm run version:bump patch` (`0.38.1 → 0.38.2`); `npm run check:version`/`check:docs`; update observed test counts.
- **No SQL/schema/IDB/migration/sync/writer/API changes**; no Supabase files.

---

## 4. Binary Acceptance Rubric

| ID | Requirement | Evidence |
|---|---|---|
| R1 | Active keypad editing under hideAmounts is legible, remasks cleanly, hides prefix while masked, preserves `= ****` preview and fee/template masking | Unit + E2E hideAmounts keypad/prefix/preview/remask |
| R2 | Initial focus/keypad mutually exclusive on compact/touch; desktop focus/keypad preserved; hideAmounts prefilled amount not auto-revealed | Unit + E2E focus/keypad/Repeat-hideAmounts |
| R3 | Mobile first-paint hierarchy targets met at 390×844 and 320×640; keypad opened fully visible/unclipped; sticky footer/no overflow/no clipping; compact spacing only | E2E geometry at 320/390/1280; screenshot/measurement |
| R4 | Validation errors focus/scroll invalid field, link error via `aria-describedby`/`aria-invalid`, preserve alert/neutral guidance behavior | Unit mapping/fields + E2E focus/ARIA |
| R5 | Keypad disclosure has valid `aria-controls`/id; keypad Done secondary while footer Save remains primary; tokens/AA/44px/compact desktop preserved | Unit/E2E ARIA + class/token checks + existing matrix |
| R6 | Existing QuickAdd contracts preserved: sticky defaults scope-key persistence (no amounts/notes/dates/templates), Repeat/due/Pay/template prefills, archive/setup guards, explicit Save/no silent writes, raw drafts/save payloads, focus trap/restore/body scroll lock, template picker behavior | Existing + updated unit/E2E suites pass; no weakened assertions |
| R7 | Docs/register/version consistent: DD-126 + conflict log, all affected specs/design/map/index/state/audit updated, version 0.38.2 across version files, check:docs/check:version pass | Docs diff + commands |
| R8 | Regression/no out-of-scope: lint 0/0, tsc clean, full Jest, blank-env build, targeted Playwright (chromium+mobile) pass; no schema/IDB/migration/sync/writer/API/Supabase changes; no new dependencies | Command outputs + git diff |

---

## 5. File Map

| Area | Files |
|---|---|
| QuickAdd core | `src/components/forms/QuickAddSheet.tsx`, `src/components/forms/QuickAddSheet.test.tsx` |
| Keypad | `src/components/forms/NumericKeypad.tsx`, `src/components/forms/NumericKeypad.test.tsx` |
| Validation | `src/components/forms/TransactionFormFields.tsx` (+ tests if added) |
| Mask helper (if needed) | `src/components/common/MaskedInput.tsx` / `src/hooks/useMaskUntilFocus.ts` (only if necessary; prefer QuickAdd-local boundary) |
| Dialog hook | `src/hooks/useDialogBehavior.ts` (only if initial focus fallback needs adjustment; prefer passing conditional ref) |
| E2E | new `e2e/quick-add-ux-pass.spec.ts`; updates to `e2e/quick-add-summary.spec.ts`, `e2e/ux-decisions-pass.spec.ts`, `e2e/ux-quality-pass-2.spec.ts`, `e2e/retention-ux-pass.spec.ts`, `e2e/templates-due-suggestions.spec.ts`, `e2e/accessibility-revamp.spec.ts` only where contract intentionally changes |
| Docs/register | `DESIGN_DECISIONS.md`, `DESIGN.md`, `specs/quick-add-ux-pass.md` (this file), `specs/quick-add-sticky-defaults.md`, `specs/ux-decisions-pass.md`, `specs/ui-accessibility-onboarding.md`, `specs/ui-ux-accessibility-revamp.md`, `specs/retention-ux-pass.md`, `specs/templates-and-due-suggestions.md`, `specs/project-spec.md`, `specs/README.md`, `ARCHITECTURE_MAP.md`, `docs/design-audit.md`, `specs/state.yaml` |
| Version | `src/lib/version.ts`, `package.json`, `package-lock.json`, `specs/state.yaml` via `npm run version:bump patch` |

---

## 6. Verification Commands

```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
npm run check:version
npm run check:docs
```

Targeted dev Playwright (chromium + mobile, workers=1, retries=0), at minimum:

```bash
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npx playwright test \
  e2e/quick-add-ux-pass.spec.ts e2e/quick-add-summary.spec.ts \
  e2e/ux-decisions-pass.spec.ts e2e/ux-quality-pass-2.spec.ts \
  e2e/retention-ux-pass.spec.ts e2e/templates-due-suggestions.spec.ts \
  e2e/accessibility-revamp.spec.ts e2e/overview-pay-card.spec.ts \
  e2e/phase1-passbook-revamp.spec.ts e2e/phase3-ledger-semantics.spec.ts \
  e2e/account-archive-hide.spec.ts e2e/phase2a-typed-accounts.spec.ts \
  e2e/phase2b-payout-plan.spec.ts e2e/overview-redesign.spec.ts \
  e2e/cursor-affordance.spec.ts \
  --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
```

Lead post-Builder gates: independent read-only code review over the checkpoint diff; Design Checker rendered re-audit at 1280×900/390×844/320×640 Light/Twilight (seeded blank-env static export) checking QuickAdd geometry, focus/keypad, masking/prefix, validation, contrast/overflow/touch; commit only after all gates pass. Do not deploy/push unless separately requested.

---

## 7. Observed verification (Builder, 2026-12-31)

- **Lint:** `npm run lint` — 0 errors / 0 warnings.
- **Types:** `npx tsc --noEmit` — clean.
- **Unit/component:** `npm test -- --runInBand` — **105 suites / 1335 tests passed** (final follow-up; new `TransactionFormFields.test.ts` 3 tests; expanded `QuickAddSheet.test.tsx` / `NumericKeypad.test.tsx` covering active editing, outside pointer/focus remask, compact keypad, zero-interaction Done remask/focus, one-shot Done-focus consumption, validation/ARIA).
- **Static build:** `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — success, 13 static routes, generated `out/sw.js` (`expense-tracker-shell-0.38.2-284483ee34803c5c`, 55 precached URLs).
- **Version/docs:** `npm run version:bump patch` (0.38.1 → 0.38.2); `npm run check:version` passes (0.38.2 across 5 files); `npm run check:docs` passes (135 local targets, 3 workspace-sibling skipped, migrations 001–022, DB v22).
- **Targeted Playwright (§6 command, chromium + mobile, workers=1, retries=0), post-review rerun:** **219 passed / 1 pre-existing viewport-conditional skip / 0 failed** (9.2m). After the final Done-focus one-shot consumption fix, affected unit suites (QuickAddSheet/NumericKeypad/TransactionFormFields) **82/82** passed and `e2e/quick-add-ux-pass.spec.ts` was rerun standalone across chromium+mobile: **20/20 passed**.
- **Changed implementation files:** `src/components/forms/QuickAddSheet.tsx`, `NumericKeypad.tsx`, `TransactionFormFields.tsx`, `QuickAddSheet.test.tsx`, `NumericKeypad.test.tsx`, new `TransactionFormFields.test.ts`, new `e2e/quick-add-ux-pass.spec.ts`; docs/register/version per W5. No schema/IDB/migration/sync/writer/API/Supabase/dependency changes.
- **Deviations/blockers:** Initial implementation had no deviations; independent review and Design Checker re-audit found follow-up defects, fixed in the same checkpoint below.

### Post-review fixes (Lead review + Design Checker re-audit, 2026-12-31)

- **Keypad Done zero-interaction leak (blocker):** `handleKeypadDone` now clears `amountEditing` unconditionally (as do `handleToggleKeypad`, template selection, chip handlers, and outside clears) so `NumericKeypad`'s `onInteraction → onChange → onDone` batch can never leave a hidden prefilled amount revealed after Done with zero prior keypad presses; verified desktop expanded + compact toggle-opened plus expression prefill in unit/E2E.
- **Outside remask independent of blur (medium):** Amount+keypad wrapper has a ref; while editing, document-level capture `pointerdown`/`focusin` clears editing when target is outside the group (Safari/touch taps on Date/Note/template/Save-as-template controls that do not move focus). Unit + E2E cover pointerdown without blur and focusin.
- **Initial focus under any `hideAmounts` open (low):** `shouldFocusAmountOnOpen = !compactOrCoarse && !hideAmounts`; empty or prefilled hidden opens now focus the heading and stay masked; only desktop/non-compact with `hideAmounts` off autofocuses Amount. Docs/DD-126/DESIGN/specs aligned; existing `ux-decisions-pass` expectations pass.
- **Visible programmatic focus rings (low):** heading, setup-notice fallback, and ChipStrip wrapper fallback use `rounded-sm` + token `focus:ring-2 focus:ring-[var(--accent-ring)] focus:ring-offset-2 focus:ring-offset-[var(--surface-card)]` (heading also focus-visible pair) matching BudgetEditor precedent.
- **Coverage/docs (low):** added E2E for compact/touch Amount focus collapsing an open custom keypad, date validation assertions (matching project-spec row), compact template-prefill Keypad→Done zero-interaction focus/masking, and broken-template overflow at 320/390/1280; qualified first-paint geometry claims (default open without due banner/setup notice; geometry fixture has no templates). Truth-up of `ARCHITECTURE_MAP.md` v0.38.1 checkpoint wording and QuickAdd docs.
- **Broken-template `sr-only` horizontal pan (medium, Design Checker):** chip removed redundant `sr-only` span (accessible name already includes `Needs template update`), ChipStrip scroll track is `relative` containing block, and `quick-add-scroll-body` adds `overflow-x-hidden`; E2E asserts scroll body `scrollWidth <= clientWidth`, `scrollLeft` stays 0 after attempted scroll, and zero document overflow with a broken template chip at 320/390/1280.
- **Done focus dropped to body (medium, Design Checker):** Done increments a focus request; post-commit effect focuses the Keypad toggle inside the dialog trap (never Amount under `hideAmounts`). Unit + E2E assert focus on `Keypad` toggle after Done on desktop/compact, hideAmounts on/off, and masked Repeat/template prefills; Escape/focus restore preserved.
- **Done-focus request made one-shot (high follow-up):** the focus effect consumes the request via a handled-nonce ref (no setState in effect) so later keypad collapses never re-fire it. Regression coverage: compact Done → reopen Keypad → focus Amount collapses keypad with Amount focused/active-revealed under `hideAmounts`; after prior Done, reopening Keypad then invalid-amount submit leaves focus on Amount, not the toggle; Done itself still lands on the Keypad toggle inside the dialog.
- **Not broadened:** pre-existing DD-116 setup-notice inline link 31px height at 320 left unchanged as non-blocking/out-of-scope.
- **Final verification after follow-up fixes:** lint 0 errors/0 warnings; `tsc --noEmit` clean; Jest **105 suites / 1335 tests** passed; blank-env build 13 routes + `out/sw.js` (`expense-tracker-shell-0.38.2-284483ee34803c5c`, 55 precached URLs); `check:version` (0.38.2) and `check:docs` pass; targeted Playwright **219 passed / 1 pre-existing viewport-conditional skip / 0 failed** after post-review fixes, plus new spec **20/20** rerun across chromium+mobile after the final Done-focus one-shot fix.
- **Lead final gates (2026-12-31):** independent review final re-review no blockers; Design Checker focused rendered re-audit **PASS** (both prior Medium findings closed, no new defects); Lead reran `npm run lint`, `npx tsc --noEmit`, `npm test -- --runInBand` (**105 suites / 1335 tests**), blank-env `npm run build` (`out/sw.js`, 55 precached URLs), `check:version`, `check:docs`, and affected Playwright (`quick-add-ux-pass`, `quick-add-summary`, `ux-decisions-pass`, `ux-quality-pass-2`, `retention-ux-pass`; chromium+mobile) **83 passed / 1 pre-existing skip / 0 failed** after the final Done-focus fix. No schema/IDB/migration/sync/writer/API/Supabase/dependency changes; ready for local checkpoint commit (no push/deploy).
