# Quick Add — Sticky Defaults

**Status:** ✅ Implemented *(Unified on `QuickAddSheet` in `v0.28.1`)*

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
