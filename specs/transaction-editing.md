# Spec: Transaction Editing

**Status:** Done (v0.17.1; account passbook entry point added `v0.39.0`)
**Scope:** Add edit capability to existing transactions and keep the responsive create-entry action from re-rendering the full transaction list. Delete already exists in `TransactionList.tsx`.

---

## 1. Why this exists

Transactions can be added via Quick Add and deleted from the transaction list, but there is no way to edit an existing transaction. Users who make a typo (wrong amount, category, account) must delete and re-enter the transaction instead of fixing it in place.

## 2. UX design

### 2.1 Entry point

Add an "Edit" button (pencil icon) next to the existing "Delete" (trash icon) in each transaction row in `TransactionList.tsx`.

### 2.2 Edit modal

Clicking "Edit" opens a centered modal overlay containing the same form fields as QuickAddForm (Amount, Date, Type, Category, From Account, To Account, Description), pre-populated with the transaction's current values.

**Modal behavior:**
- Close via X button, Cancel button, or Escape key
- Click outside the modal to close
- Focus trap while open (Tab cycles within modal)
- On close, focus returns to the Edit button that triggered it
- On save, modal closes and transaction list updates via existing `TransactionContext.updateTransaction`

### 2.3 Form reuse

The edit form should share field rendering logic with QuickAddForm — extract a shared `TransactionFormFields` component rather than duplicating the grid.

### 2.4 Add entry point

Each responsive "+ Add" button opens its own create-mode instance of `EditTransactionModal`, reusing the component used by the edit flow. The open state lives in a leaf `AddTransactionButton` client component, not in `TransactionList`. Toggling the Add dialog therefore re-renders only the button subtree; the list and its context subscription are untouched.

Local Chromium smoke, 5,000 transactions loaded with 50 visible rows: opening the Add dialog took 275.8 ms with the state in `TransactionList` and 13.9 ms after moving it to the leaf component. The smoke ran against the same implementation on the prior worktree.

## 3. Implementation plan

### 3.1 Shared form fields component

Extract from `QuickAddForm.tsx` into `src/components/forms/TransactionFormFields.tsx`:

```typescript
interface TransactionFormFieldsProps {
  form: {
    amount: string;
    date: string;
    type: TransactionType;
    category: string;
    fromAccount: string;
    toAccount: string;
    description: string;
  };
  onFieldChange: <K extends keyof FormState>(field: K, value: FormState[K]) => void;
  error: string | null;
}
```

Returns the same grid of Input/Dropdown fields as QuickAddForm (lines 192–268 of QuickAddForm), minus the submit button and header.

### 3.2 Update QuickAddForm

Import and use `TransactionFormFields` instead of rendering the grid inline. Keep the form state, validation, submit logic, and header in QuickAddForm — only the field rendering is extracted.

### 3.3 Edit modal component

New file: `src/components/forms/EditTransactionModal.tsx`

- Receives `transaction: Transaction | null` and optional `mode` (`edit` by default); null closes edit mode, while create mode opens without an existing transaction
- When a transaction is provided, initializes form state from it
- On save: calls `ctx.updateTransaction(updatedTx)` then closes
- On cancel/close: resets to null
- Portal-based overlay with backdrop
- aria-modal, role="dialog", aria-labelledby
- Focus trap (use `useEffect` + ref to trap Tab)
- Closes on Escape key

### 3.4 Update TransactionList

- Import and render `EditTransactionModal`
- Add `editingTx` state: `Transaction | null`
- Add "Edit" button (pencil icon SVG, same as delete pattern) next to existing delete button
- onClick sets `editingTx` to the transaction
- Pass `editingTx` to the modal; on close set back to null

### 3.5 Add isolation (v0.17.1)

The state boundary and render contract are defined in §2.4.

New file: `src/components/summary/AddTransactionButton.tsx`

- Accepts `className` so both responsive layouts keep their existing button styling
- `TransactionList` keeps only the edit modal and its `editingTx` state

### 3.6 URL search synchronization

The search draft tracks the last observed URL `q` value. A guarded render-time adjustment resets the draft only when `q` changes externally, preserving local typing without a state-setting effect. Enter or blur commits the draft to the URL; the committed query is mirrored with the other allowlisted filters. Persistence is owned by the transaction-filter contract, not by the draft synchronization itself. The regression contract is covered by `TransactionList.test.tsx` (search draft sync).

### 3.7 Account passbook entry point (v0.39.0)

The account passbook reuses the same `EditTransactionModal` without creating a second form:

- `AccountPassbookTable` accepts optional `onEditTransaction?: (transaction: Transaction) => void`; it does not embed the modal. Expanded desktop row details and expanded mobile card details render an explicit **Edit** action alongside `View in Ledger →` only when the callback is present. Row click/expand remains inspection and Edit never toggles expansion.
- The mobile passbook card outer element is not `role="button"`; the summary is a real `<button type="button" aria-expanded aria-controls>` with keyboard activation/focus ring/44px target, and Edit / `View in Ledger` live in the expanded details sibling (no nested interactive controls).
- `AccountDetailContent` owns `editingTx` state and mounts one `<EditTransactionModal transaction={editingTx} onClose={() => setEditingTx(null)} />`; saving goes through existing `TransactionContext.updateTransaction` and refreshes row/running balance/ending balance/open Reconcile expected/difference in-session without reload or snapshot rewrite. Transfers stay a single row updating both derived account passbooks; reconciliation adjustment edits keep immutable type/account/kind fields; archived-account edit stays available while Add Entry is disabled.
- Both `View in Ledger →` links use `/transactions?account=<encoded account id>&month=all` with existing allowlisted filter params via plain document navigation (so a detail `?id=` query cannot race filter hydration).
- No Delete action or adjustment-history/edit UI was added to `ReconcileDrawer` or `/available-balance`. See [`account-ledger-entry-and-edit.md`](account-ledger-entry-and-edit.md).

## 4. Files to modify

| File | Change |
|---|---|
| `src/components/forms/QuickAddForm.tsx` | Extract field grid to `TransactionFormFields`, import and use it |
| `src/components/forms/TransactionFormFields.tsx` | **New** — shared field grid |
| `src/components/forms/EditTransactionModal.tsx` | **New** — modal wrapper with form |
| `src/components/summary/AddTransactionButton.tsx` | **New** — leaf Add button owning the create modal state |
| `src/components/summary/TransactionList.tsx` | Add Edit button + modal; render leaf Add buttons |
| `src/components/summary/TransactionList.test.tsx` | **New** — Add toggle does not re-invoke `useTransactionContext` |
| `src/components/accounts/AccountPassbookTable.tsx` | `v0.39.0` — optional `onEditTransaction`, desktop/mobile Edit actions, accessible mobile card, filtered Ledger deep link |
| `src/app/accounts/detail/page.tsx` | `v0.39.0` — owns `editingTx` + `EditTransactionModal`, passes callback to passbook |
| `src/components/accounts/AccountPassbookTable.test.tsx`, `src/app/accounts/detail/page.test.tsx`, `e2e/account-ledger-entry-edit.spec.ts` | `v0.39.0` — passbook Edit/callback/mobile a11y/modal save-refresh/archived/ledger link coverage |

## 5. Accessibility requirements

- Modal has `role="dialog"`, `aria-modal="true"`, `aria-labelledby` pointing to the heading
- Focus trapped inside modal while open
- Escape key closes modal
- Close button has `aria-label="Close"` (X icon) or text "Cancel"
- Focus returns to the triggering Edit button on close
- Form fields inherit existing labels from `TransactionFormFields`

## 6. Validation

Same validation rules as QuickAddForm:
- Amount must be positive number
- Date required
- Category required
- From/To accounts required per transaction type rules
- Transfer must have different From and To accounts

## 7. Test considerations

- Modal opens/closes correctly
- Add controls open and close the create dialog without re-invoking `useTransactionContext`
- Pre-populated fields match the transaction data
- Save updates the transaction and closes
- Cancel closes without saving
- Escape key closes
- Focus trap works (Tab stays within modal)
- Summary Quick Add remains unchanged
- Search draft synchronization preserves typing, Enter/blur commits, and external URL resets

## 8. Non-goals

- No batch editing
- No drag-to-reorder transactions
- No undo after save (user can edit again)
