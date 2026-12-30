# Payout Calculator

**Status:** ✅ Implemented

A standalone calculator for splitting a total payout amount across people or categories.

---

## Route

`/payout`

## Purpose

Provides a quick calculator for splitting a lump-sum payout (e.g. salary, freelance income) into designated shares. Savings has a sub-split into Emergency/Wants/Investment/Motor. The result is saved to IndexedDB for record-keeping but **does not** create ledger transactions.

## How It Works

### Inputs

| Field | Description |
|-------|-------------|
| **Total Amount** | Gross payout amount (₱) |
| **Split Mode** | `By Percentage` or `By Amount` |
| **Person Rows** | Each person gets a name + percentage or amount. Default names: Savings, Gy, John, Sona, Daryl |

### Validation

- Total amount must be > 0
- In percentage mode, all rows must sum to ~100%
- In amount mode, all amounts must sum to ~total amount
- Sub-split percentages must sum to ~100% per person

### Output

Read-only table showing each person's calculated amount. If a person has sub-split enabled, their amount is further broken down into Emergency/Wants/Investment/Motor.

### Save

Saves the validated payout to IndexedDB `payouts` atomically with its sync-queue entry. While the write is pending, the save button is disabled and shows "Saving…". A successful write shows "✓ Saved!" for 3 seconds; a rejected write leaves the payout unsaved and shows "Save failed — please try again." Repeated clicks during one write are ignored, preventing duplicate records.


## Data Model

**Store:** `payouts`

```typescript
interface Payout {
  id: string;
  date: string;          // ISO date
  totalAmount: number;
  splitMode: 'amount' | 'percentage';
  splits: { person: string; value: number }[];
  savingsSubSplit?: {
    emergencyPct: number;   // default 50
    wantsPct: number;       // default 15
    investmentPct: number;  // default 20
    motorPct: number;       // default 15
  };
}
```

## Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| **No ledger writes** | Payout calculator is a planning tool. Creating actual income/expense records from it would require user review. Phase 1 scope. User confirmed. |
| **Savings sub-split hardcoded** | 4 categories (Emergency 50%, Wants 15%, Investment 20%, Motor 15%) based on user's existing budget system. Per-person independent percentages via later refactor. |
| **Saves one canonical sub-split** | When saving, only the first person with sub-split enabled is saved as `savingsSubSplit`. Simplifies the data model — sufficient for single-person savings tracking. |

## Responsive Rows (`v0.32.0`)

Person/savings input rows stack below `sm` so the Name input stays readable at 320px/390px:

- Line 1: full-width Name input (`w-full min-w-0`) with a visible **Name** label on mobile.
- Line 2: `flex items-end gap-2` with amount `flex-1 min-w-0` plus `h-11 w-11 shrink-0` sub-split and delete buttons.
- At `sm+` the row restores the horizontal layout (`sm:flex-1` name, `sm:w-32 shrink-0` amount, `shrink-0` buttons; desktop compact `lg:h-9 lg:w-9`), and inputs/buttons use `min-h-11 lg:min-h-9` touch sizing.

## E2E Tests

`e2e/payout-calculator.spec.ts` covers:
- Adding/removing people
- Percentage vs amount mode switching
- Validation warnings
- Save flow
- 390px/320px responsive row width (`Person 1 name` input ≥ 180px) and zero horizontal overflow

## Files

| File | Role |
|------|------|
| `src/app/payout/page.tsx` | Full route — input form, output table, validation, save |
| `src/types/index.d.ts` | `Payout`, `PayoutSplit` interfaces |
| `src/lib/idb.ts` | `addPayout()` |


## Payout Plan Board Copy & Mobile Cycle Rail (`v0.37.0`, DD-116/DD-122)

- The `/plan?tab=payout` empty state uses plain language (no raw `/payout` route mention or personal example account names) with `No payout cycles yet` and `Create First Payout Plan`; the legacy standalone calculator link on the Payout tab is clearly labeled `Open legacy payout calculator` and remains accessible at `/payout`.
- At `<md`, the payout cycle selector rail wraps (`flex-wrap`) so every cycle tab is discoverable at 320/390 without clipping or hidden horizontal overflow; WAI-ARIA `role="tablist"`/roving `tabIndex`/Arrow/Home/End keyboard behavior and `aria-selected`/`aria-controls` remain unchanged.
- Verified by `PayoutPlanBoard.test.tsx` and `e2e/retention-ux-pass.spec.ts` R10.
