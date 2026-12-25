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

## Files

| File | Role |
|------|------|
| `src/components/forms/QuickAddSheet.tsx` | Sticky defaults after submit, `Ctrl/Cmd+Enter` submit, Phase 3 Refund & Transfer Fee support, `scopeKey` reset |
| `src/components/forms/QuickAddSheet.test.tsx` | Sticky-default, Refund, Transfer Fee, and `Ctrl/Cmd+Enter` unit tests |
| `e2e/quick-add-summary.spec.ts` | Unified `QuickAddSheet` → Summary sync & sheet accessibility E2E coverage |
