# Quick Add — Sticky Defaults

**Status:** ✅ Implemented *(Unified on `QuickAddSheet` in `v0.28.1`; scope-keyed persisted defaults + Repeat added `v0.37.0`, DD-118)*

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

## Sheet Accessibility

Legacy inline `QuickAddForm` (`#quick-add-panel`) was retired in `v0.28.1`. See [`ui-accessibility-onboarding.md`](ui-accessibility-onboarding.md#quick-add-accessibility-updated-v0281--superseded-mobile-inline-disclosure) for the unified `QuickAddSheet` modal/sheet contract.

### Sticky mobile footer & chip rails (`v0.32.0`)

- Dialog shell is `flex max-h-[90dvh] flex-col overflow-hidden` (mobile bottom sheet, desktop centered):
  - fixed `shrink-0` header (drag handle, title/close, transaction type tabs);
  - scrollable body `min-h-0 flex-1 overflow-y-auto overscroll-contain` containing refund toggle, amount/keypad, account/category chips, fee section, date/note;
  - sticky footer `shrink-0 border-t bg-[var(--surface-card)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]` containing validation error + full-width `min-h-11` Submit CTA. Save stays visible without scrolling the body at 390×844 and 320×640 while the body scrolls.
- Account/category `ChipStrip` wrappers are `relative min-w-0 max-w-full`; tracks use `snap-x`/`snap-start` horizontal scroll and toggle left/right gradient fades based on real scroll position/overflow (`scroll` listener + `ResizeObserver`), hidden when there is no overflow. The active/selected chip calls `scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })` on open/selection change, guarded when `scrollIntoView` is unavailable. Chips and type tabs are `min-h-11 lg:min-h-9` (≥44px below `lg`, compact desktop).
- `useDialogBehavior` initial focus (amount input), Tab trap, Escape, focus restore, body scroll lock, and `aria-label="Quick Add Transaction"` are preserved.

## Files

| File | Role |
|------|------|
| `src/components/forms/QuickAddSheet.tsx` | Sticky defaults after submit, `Ctrl/Cmd+Enter` submit, Phase 3 Refund & Transfer Fee support, `scopeKey` reset |
| `src/components/forms/QuickAddSheet.test.tsx` | Sticky-default, Refund, Transfer Fee, and `Ctrl/Cmd+Enter` unit tests |
| `e2e/quick-add-summary.spec.ts` | Unified `QuickAddSheet` → Summary sync & sheet accessibility E2E coverage |


## Scope-Keyed Persisted Defaults & Ledger Repeat (`v0.37.0`, DD-118)

- **What persists:** Only non-monetary sticky selections — `type`, category name, `fromAccount`, and `toAccount` — are stored in device-local `localStorage['expense_tracker_quick_add_defaults_v1']` as `{ version: 1, scopeKey, defaults }`, where `scopeKey` includes auth state, user id, auth generation, and verified/locked marker. `amount`, transfer `feeAmount`, `description`/note, `date`, and template selection are never persisted; storage reads/writes are wrapped in `try/catch`.
- **Restore & sanitize:** On open, saved defaults are applied only when the record's `scopeKey` matches the current verified scope. Archived/unknown accounts resolve to empty (active picker accounts only), categories must exist for the selected type, and archived/missing values clear silently (no false archived alert). Other scopes' records are ignored and never leak. When no persisted defaults exist and exactly one active account/category exists, single unambiguous choices preselect (e.g., one active account + one expense category).
- **After submit:** Existing behavior stays — amount, note, and transfer fee clear, `entryKind` resets to standard, and type/category/accounts remain sticky (and the non-monetary sticky set persists for later sessions).
- **Ledger `Repeat`:** Mobile row action menu and desktop row actions expose `Repeat` for non-`reconciliation_adjustment` rows. It opens `QuickAddSheet` prefilled from the selected transaction (type/refund entryKind, category display name, from/to accounts, transfer fee when present, description, amount) with the date reset to today and no ledger write until Save. Archived referenced accounts flow through the existing QuickAdd prefill safeguards (cleared with archived alert; no auto-fallback). Adjustment rows omit Repeat. The menu closes, QuickAdd takes focus, and closing QuickAdd restores focus to the row trigger where feasible.
- **Discoverability additions (`v0.37.0`):** Missing account/category setup notice with Settings deep links and `Add one in Settings` validation suffix; after saving a template, a visible polite hint links `/settings?section=templates` for scheduling Due & Payday reminders; template chips with archived/missing refs show a visible + accessible warning indicator (`Needs template update`) while selection guidance still shows the alert.
- **Tests:** `QuickAddSheet.test.tsx` (persistence scope isolation/no sensitive fields/archived clear/single preselect/setup notice/broken chip/warning), `TransactionList.test.tsx` (Repeat mobile/desktop/adjustment exclusion/focus), `e2e/retention-ux-pass.spec.ts` R1/R5/R6/R10.
