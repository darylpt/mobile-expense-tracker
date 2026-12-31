# Quick Add — Sticky Defaults

**Status:** ✅ Implemented *(Unified on `QuickAddSheet` in `v0.28.1`; scope-keyed persisted defaults + Repeat added `v0.37.0`, DD-118; active-editing masking, compact keypad/focus, and validation targeting refined `v0.38.2`, DD-126; entry labels, template picker/chip titles, searchable rails, and setup links refined `v0.39.0`, DD-127–DD-130)*

A UX optimization for `QuickAddSheet`: after submitting a transaction, `type`, `category`, and account selections persist instead of resetting to empty defaults, while per-entry fields clear cleanly.

---

## What It Does

After adding a transaction via `QuickAddSheet`:

- **Clears:** `amount`, `description`/note, transfer `feeAmount`/`feeEnabled`, and resets `entryKind` to `'standard'`
- **Stays the same:** `type`, `category`, and accounts (`fromAccount` / `toAccount`; after a Refund, the refund destination account normalizes into `fromAccount` for the next standard outflow)

This means for repetitive entries (e.g. daily coffee), the user only enters the amount and submits (`Save` or `Ctrl/Cmd+Enter`).

## Why This Design

Three options were considered:

| Option | Pros | Cons |
|--------|------|------|
| **1. "Copy Last" link** | One extra tap, explicit | Only covers one previous entry |
| **2. Recent chips** | Most visual, flexible | Takes space on mobile, more code |
| **3. Sticky defaults (chosen)** | Zero extra UI chrome | Requires clearing note/fee/refund per entry |

**Chosen: Option 3** — covers 90% of repetitive entries alongside 1-tap account/category chips in `QuickAddSheet`.

## Account-Scoped Entry Context (v0.39.0)

- Accounts hub `+ Add` / account detail `Add Entry` open Quick Add with an **ephemeral** `accountContext: { accountId }`; liability pay shortcuts pass `{ accountId, direction: 'in' }` with `type: 'transaction'`. The context is never persisted into sticky defaults.
- The pure `src/lib/account-entry.ts` resolver maps the locked account + current/sticky type/entry kind/transfer direction onto canonical slots: Outflow locks `fromAccount` (`From <account>`), Inflow locks `toAccount` (`To <account>`), Refund locks `toAccount` (`Refund to <account>`), and Transfer locks one leg with an active non-self counterparty (`From <account>` / `Into <account>` with `aria-pressed` `Out of`/`Into` direction control).
- While account-scoped the locked account chip rail is hidden (read-only context label shown), the counterparty rail excludes the locked and archived accounts, and the templates strip/template picker/Save-as-template controls are hidden because templates carry their own accounts and must not silently replace the locked account. Global Quick Add keeps editable chip rails and templates.
- Context wins over conflicting prefill account fields, re-runs on type/refund/direction/account-list refresh and submit sanitization, preserves valid counterparty across changes, clears archived/missing/self counterparties with the existing inline archived error, and blocks submit when the locked account is archived/missing.
- **Close or submit clears the context** (and direction state): the next global Quick Add shows normal editable chips, templates, and the existing sticky type/category/account behavior. This is a lock for the open sheet only, not a persisted mode.
- Tests: `src/lib/account-entry.test.ts`, `QuickAddSheet.test.tsx` account-scoped suite, `accounts/page.test.tsx`, `accounts/detail/page.test.tsx`, `e2e/account-ledger-entry-edit.spec.ts`.

## Sheet Accessibility

Legacy inline `QuickAddForm` (`#quick-add-panel`) was retired in `v0.28.1`. See [`ui-accessibility-onboarding.md`](ui-accessibility-onboarding.md#quick-add-accessibility-updated-v0281--superseded-mobile-inline-disclosure) for the unified `QuickAddSheet` modal/sheet contract.

### Sticky mobile footer & chip rails (`v0.32.0`)

- Dialog shell is `flex max-h-[90dvh] flex-col overflow-hidden` (mobile bottom sheet, desktop centered):
  - fixed `shrink-0` header (drag handle, title/close, transaction type tabs);
  - scrollable body `min-h-0 flex-1 overflow-y-auto overscroll-contain` containing refund toggle, amount/keypad, account/category chips, fee section, date/note;
  - sticky footer `shrink-0 border-t bg-[var(--surface-card)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]` containing validation error + full-width `min-h-11` Submit CTA. Save stays visible without scrolling the body at 390×844 and 320×640 while the body scrolls.
- Account/category `ChipStrip` wrappers are `relative min-w-0 max-w-full`; tracks use `snap-x`/`snap-start` horizontal scroll and toggle left/right gradient fades based on real scroll position/overflow (`scroll` listener + `ResizeObserver`), hidden when there is no overflow. The active/selected chip calls `scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })` on open/selection change, guarded when `scrollIntoView` is unavailable. Chips and type tabs are `min-h-11 lg:min-h-9` (≥44px below `lg`, compact desktop).
- `useDialogBehavior` Tab trap, Escape, focus restore, body scroll lock, and `aria-label="Quick Add Transaction"` are preserved. Initial focus is context-dependent (DD-126, v0.38.2): only desktop/non-compact with `hideAmounts` off focuses the Amount input on open (empty or raw prefill allowed); compact `<md` or coarse-pointer/touch opens and **any** `hideAmounts` on open (empty amount or non-empty Repeat/template/due prefill) focus the dialog heading inside the trap instead (no OS keyboard, no auto-reveal).

## Files

| File | Role |
|------|------|
| `src/components/forms/QuickAddSheet.tsx` | Sticky defaults after submit, `Ctrl/Cmd+Enter` submit, Phase 3 Refund & Transfer Fee support, `scopeKey` reset; v0.39.0 ephemeral account-scoped context, direction control/counterparty rail, template hiding, archived guards |
| `src/lib/account-entry.ts` | v0.39.0 pure account-context resolver for Outflow/Inflow/Refund/Transfer slots and labels |
| `src/context/QuickAddContext.tsx` | v0.39.0 `QuickAddPrefill.accountContext` contract |
| `src/components/forms/QuickAddSheet.test.tsx` | Sticky-default, Refund, Transfer Fee, `Ctrl/Cmd+Enter`, and v0.39.0 account-scoped entry tests |
| `src/lib/account-entry.test.ts` | v0.39.0 resolver table/self-transfer/archived/counterparty tests |
| `e2e/quick-add-summary.spec.ts` | Unified `QuickAddSheet` → Summary sync & sheet accessibility E2E coverage |


## Scope-Keyed Persisted Defaults & Ledger Repeat (`v0.37.0`, DD-118)

- **What persists:** Only non-monetary sticky selections — `type`, category name, `fromAccount`, and `toAccount` — are stored in device-local `localStorage['expense_tracker_quick_add_defaults_v1']` as `{ version: 1, scopeKey, defaults }`, where `scopeKey` includes auth state, user id, auth generation, and verified/locked marker. `amount`, transfer `feeAmount`, `description`/note, `date`, and template selection are never persisted; storage reads/writes are wrapped in `try/catch`.
- **Restore & sanitize:** On open, saved defaults are applied only when the record's `scopeKey` matches the current verified scope. Archived/unknown accounts resolve to empty (active picker accounts only), categories must exist for the selected type, and archived/missing values clear silently (no false archived alert). Other scopes' records are ignored and never leak. When no persisted defaults exist and exactly one active account/category exists, single unambiguous choices preselect (e.g., one active account + one expense category).
- **After submit:** Existing behavior stays — amount, note, and transfer fee clear, `entryKind` resets to standard, and type/category/accounts remain sticky (and the non-monetary sticky set persists for later sessions).
- **Ledger `Repeat`:** Mobile row action menu and desktop row actions expose `Repeat` for non-`reconciliation_adjustment` rows. It opens `QuickAddSheet` prefilled from the selected transaction (type/refund entryKind, category display name, from/to accounts, transfer fee when present, description, amount) with the date reset to today and no ledger write until Save. Archived referenced accounts flow through the existing QuickAdd prefill safeguards (cleared with archived alert; no auto-fallback). Adjustment rows omit Repeat. The menu closes, QuickAdd takes focus, and closing QuickAdd restores focus to the row trigger where feasible.
- **Discoverability additions (`v0.37.0`):** Missing account/category setup notice with Settings deep links and `Add one in Settings` validation suffix; after saving a template, a visible polite hint links `/settings?section=templates` for scheduling Due & Payday reminders; template chips with archived/missing refs show a visible + accessible warning indicator (`Needs template update`) while selection guidance still shows the alert.
- **Tests:** `QuickAddSheet.test.tsx` (persistence scope isolation/no sensitive fields/archived clear/single preselect/setup notice/broken chip/warning), `TransactionList.test.tsx` (Repeat mobile/desktop/adjustment exclusion/focus), `e2e/retention-ux-pass.spec.ts` R1/R5/R6/R10.

## Active Editing, Compact Keypad & Validation (`v0.38.2`, DD-126)

- **Active amount editing (hideAmounts):** Amount+keypad editing session starts on native Amount focus/pointer/keyboard interaction or keypad key interaction; raw draft + `₱` prefix visible only while active; re-masks on keypad `Done` (even with zero prior keypad interactions), Hide pad, sheet close, focus or pointer/touch interaction moving outside the Amount+keypad group (document `pointerdown`/`focusin`, independent of blur), and `hideAmounts` toggle-on. Inline preview stays `= ****`; fee masking unchanged. Any `hideAmounts` open (empty or non-empty Repeat/template/due prefill) focuses the heading and stays masked.
- **Compact/mobile keypad & focus:** `<md` defaults keypad collapsed (`Keypad` toggle) and focuses the heading; `md+` keeps expanded keypad. Compact/coarse never autofocus editable Amount; focusing Amount collapses an open custom keypad; opening keypad blurs Amount and waits for keypad interaction before revealing a masked prefill. Keypad wrapper `id="quick-add-keypad"`; toggle `aria-controls` only while open; opening scrolls Amount+keypad into the body view (reduced motion aware); collapsed keypad unmounts. Compact spacing keeps a default open without due banner/setup notice (geometry fixture without templates) at 390×844 first paint (Amount + From + Category) and 320×640 (Amount + From fully; Category heading begins) with sticky Save visible and zero overflow; due banner/setup notice/templates can push content lower. Broken template chips never widen/pan the scroll body (`relative` track, combined `aria-label`, `overflow-x-hidden` body).
- **Validation targeting:** `validateTransactionFormWithField` maps exact existing messages to fields while `validateTransactionForm` stays string-compatible for Edit. QuickAdd submit validation links `#quick-add-error` via `aria-describedby`/`aria-invalid` on inputs and `aria-describedby` on rail groups, scrolls inside the body, and focuses the invalid input/chip or setup-notice fallback (same-account → To, both-accounts → From); neutral guidance/async errors never steal focus. Programmatic focus targets carry visible token focus rings.
- **Keypad Done:** neutral operator styling; footer Save remains the single primary action; after Done collapses the keypad, focus moves inside the dialog to the Keypad toggle.

## Deferred Polish Pass — Labels, Templates, Search & Setup Links (`v0.39.0`, DD-127–DD-130)

- **Terminology (DD-127):** QuickAdd tabs/submit use `Expense`/`Income`/`Transfer` + `Save Expense`/`Save Income`/`Save Transfer`; Settings Templates uses `Expense`/`Income`/`Transfer` + `Refund` badge. Stored enums/refund semantics and account-flow metrics (`Inflow`/`Outflow`/`Payments`/`Charges`) are unchanged.
- **Template picker/chips (DD-128):** picker item selection closes/unmounts, clears search, resets list scroll, announces `Selected template “<name>”.`, and focuses `All (N)` (fixed or compact/coarse variable) or Amount (desktop fine variable); compact opens focus the picker panel not search; first Escape collapses picker/restores `All (N)`, second closes sheet. Chips keep single-line truncation and add `title` equal to the masked composed `aria-label` (wrapping explicitly rejected).
- **Searchable rails (DD-129):** at ≥7 options, From/To Account and Category rails lead with a Search chip opening an inline filter panel (case-insensitive, archived excluded, type-filtered, no-match status, full-width `aria-pressed` results, one panel open at a time, Escape hierarchy, selected-chip focus, validation fallback skips Search trigger); ≤6 fixture geometry unchanged.
- **Setup links (DD-130):** notice links are atomic `inline-flex` action rows ≥44×44 below `lg`/compact `lg:min-h-9` with ≥8px list spacing, exact copy/hrefs, notice focus ring/validation fallback preserved. See [`quick-add-polish-pass.md`](quick-add-polish-pass.md).
