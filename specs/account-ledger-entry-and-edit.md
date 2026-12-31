# Spec: Account-Scoped Quick Add & Account Passbook Editing (`v0.40.0`)

**Status:** ✅ Done (`v0.40.0`, IDB `v22`, migrations through `022` unchanged)
**Scope:** Slice 1 (account-scoped Quick Add entry) + Slice 2 (Edit from the account passbook + filtered Ledger deep link). **No IDB/schema/sync/backup/CSV/SQL migration change.**

---

## 1. Purpose

- Opening Quick Add from an account card (`+ Add`) or account detail (`Add Entry` / `Pay Card` / liability pay) must keep that account as an explicit temporary target regardless of Outflow, Inflow, Refund, or Transfer mode, instead of silently moving or losing the selected account when the transaction type changes.
- The account passbook should allow correcting an existing entry in place through the existing shared `EditTransactionModal` instead of building a second edit form, with the row, running balance, ending balance, and open reconciliation expected/difference updating through `TransactionContext` without a reload.

---

## 2. Data model (unchanged)

- No new fields, stores, migrations, SQL, backup format version, CSV format, or sync/outbox changes.
- Account context is **ephemeral in-memory UI state** carried by `QuickAddPrefill.accountContext`; it is never persisted to IndexedDB/localStorage, cleared on close and after submit, and not stored in Quick Add sticky defaults.
- Passbook editing reuses the existing `TransactionContext.updateTransaction` writer and `EditTransactionModal` validation/semantics (standard/refund/transfer/fee/reconciliation adjustment rules preserved). Balances/running balances remain derived by `buildAccountPassbook` and `calculateExpectedBalances`; balance snapshots stay independent and are never rewritten by an edit.
- Quick Add submission still flows through existing `addTransaction`; no direct IDB calls.

### `src/lib/account-entry.ts` contract

```ts
export type AccountEntryDirection = 'out' | 'in';

export interface QuickAddAccountContext {
  accountId: string;
  /** Only meaningful for Transfer; default 'out'. */
  direction?: AccountEntryDirection;
}

export function resolveAccountEntry(input: {
  context: QuickAddAccountContext;
  type: TransactionType;
  entryKind?: TransactionEntryKind | string | null;
  accounts: readonly Account[];
  fromAccount?: string;
  toAccount?: string;
  direction?: AccountEntryDirection;
  validateAccounts?: boolean;
}): AccountEntryResolution;
```

| Type / kind / direction | Locked account slot | Label | Counterparty |
| --- | --- | --- | --- |
| `expense`, `standard` | `fromAccount = accountId` | `From <account>` | none |
| `expense`, `refund` | `toAccount = accountId` | `Refund to <account>` | none |
| `income` | `toAccount = accountId` | `To <account>` | none |
| `transaction`, `out` | `fromAccount = accountId` | `From <account>` | `toAccount = chosen active counterparty` |
| `transaction`, `in` | `toAccount = accountId` | `Into <account>` | `fromAccount = chosen active counterparty` |

- The resolver never allows a self-transfer; a counterparty must be an active account different from the locked account, and a valid active counterparty is preserved across direction/type/refresh changes.
- Archived/missing locked accounts report `lockedAccountUnavailable`; archived/missing/self counterparties clear and report `counterpartyCleared`. Both surface the existing inline archived-account error and block submit.
- `validateAccounts: false` keeps prefill slots safe while accounts are still loading.

---

## 3. Key decisions

| Decision | Choice |
| --- | --- |
| Account context owns slots | `accountContext` wins over conflicting `prefill.fromAccount` / `prefill.toAccount`. The resolver maps the current/sticky transaction type through the context instead of silently flipping type on open; default Outflow remains the common opening state. |
| Re-run resolver everywhere | Every type change, refund toggle, transfer-direction change, account-list refresh, render sync, and submit/sanitize step resolves slots through the same pure resolver (no duplicated JSX/handler mapping). |
| Locked account presentation | Plain read-only context banner/label identifies the locked account (with the transfer direction control `Out of <account>` / `Into <account>`, `aria-pressed`, and counterparty rail only for Transfers). The locked account chip rail is hidden; archived accounts stay out of counterparty choices. |
| Templates while scoped | Template strip, template picker, and Save-as-template controls are hidden while account-scoped because templates store their own accounts and must not silently replace the locked account. Global Quick Add keeps editable chips and templates. |
| Ephemeral lock | Context lives only on the open sheet's prefill, clears on close and after submit, and never enters sticky persistence. Next global Quick Add shows normal editable chip rails and existing sticky behavior. |
| Callers | All four account shortcuts pass `accountContext`: Accounts hub `+ Add`, Account detail `Add Entry` (`{ accountId }`); Accounts hub Pay and Account detail liability pay (`{ type: 'transaction', accountContext: { accountId, direction: 'in' }, category, description }`). Archived cards/detail keep their CTAs disabled/guarded. Existing Pay Card / Debt badge behavior remains for transfers into a liability account. |
| Passbook edit ownership | `AccountPassbookTable` is presentational: it accepts optional `onEditTransaction?: (transaction: Transaction) => void` and renders one explicit **Edit** action in expanded desktop row details and expanded mobile card details alongside `View in Ledger →`. `AccountDetailContent` owns `editingTx` and mounts one `<EditTransactionModal transaction={editingTx} onClose={() => setEditingTx(null)} />`. Row click/expand remains inspection only. |
| Mobile card semantics | Outer mobile card is no longer `role="button"`; a real summary `<button type="button">` toggles expansion with `aria-expanded`/`aria-controls`, keyboard activation, and focus rings. Edit / `View in Ledger` live in the expanded details sibling, never nested inside the summary button. |
| Filtered Ledger link | Both `View in Ledger →` links point to `/transactions?account=<encoded account id>&month=all` using only the existing allowlisted filter params (`month`, `type`, `account`, `cat`, `q`). They use plain document navigation like other Ledger tab entry points so a previous detail query (`?id=...`) cannot race existing filter hydration; no new URL param and no filter-persistence behavior change. |
| Archived history edit | Edit remains available on archived accounts because editing history is allowed; Add Entry stays disabled. `EditTransactionModal` preserves referenced archived accounts with `(Archived)` labels. |
| Invariants | Refunds, transfer fees, transfers (single row; updating both derived account passbooks), and reconciliation adjustments keep their existing semantics; adjustment edits keep immutable type/account/kind fields. Balances update via context; no auto-repost/new snapshot rewrite; a row that leaves the filtered passbook disappears cleanly. No Delete action or adjustment-history UI added. |

---

## 4. File map

| File | Role |
| --- | --- |
| `src/lib/account-entry.ts` | **New** pure account-context resolver + types/helpers |
| `src/context/QuickAddContext.tsx` | Adds `QuickAddPrefill.accountContext` and re-exports account-context types |
| `src/components/forms/QuickAddSheet.tsx` | Applies/re-runs resolver, direction control, locked context rendering, template hiding, archived guards, submit sanitization, ephemeral clear. **Pay Card / Debt badge preserved** |
| `src/app/accounts/page.tsx` | Accounts hub `+ Add` and Pay Card/liability shortcuts pass `accountContext` |
| `src/app/accounts/detail/page.tsx` | Detail `Add Entry` / pay pass `accountContext`; owns `editingTx` and mounts `EditTransactionModal`; passes `onEditTransaction` to passbook |
| `src/components/accounts/AccountPassbookTable.tsx` | Optional `onEditTransaction`, desktop/mobile Edit actions, accessible mobile summary button/expanded details sibling, filtered deep link |
| `src/lib/account-entry.test.ts` | **New** resolver table + edge tests |
| `src/components/forms/QuickAddSheet.test.tsx` | Account-scoped entry, refund, transfer direction/counterparty, archived, template hiding, ephemeral lock tests |
| `src/components/accounts/AccountPassbookTable.test.tsx` | Desktop/mobile Edit, callback absence, deep link, mobile accessibility tests |
| `src/app/accounts/detail/page.test.tsx` | **New** modal ownership/save-refresh, archived edit, caller context tests |
| `src/app/accounts/page.test.tsx` | Hub Add/Pay account-context caller test |
| `e2e/account-ledger-entry-edit.spec.ts` | **New** offline blank-env E2E journeys + layout matrix |
| `playwright.prod.config.ts` | Includes the new E2E spec in static-export suite |
| Docs | `specs/account-ledger-entry-and-edit.md` (new), `specs/README.md`, `specs/project-spec.md`, `specs/transaction-editing.md`, `specs/quick-add-sticky-defaults.md`, `specs/account-archive-hide.md`, `DESIGN.md`, `ARCHITECTURE_MAP.md`, `specs/state.yaml`, version `0.39.0` |

---

## 5. Acceptance criteria

1. Account context maps Outflow→locked `fromAccount`, Inflow→locked `toAccount`, Refund→locked `toAccount`, Transfer out/in→locked source/destination with an active non-self counterparty; conflicting prefill account fields lose; current/sticky type is mapped without forced type flips.
2. Resolver re-runs on type change, refund toggle, direction change, account-list refresh, and submit; valid counterparty preserved, archived/missing/self counterparty cleared, archived/missing locked account blocks submit with the inline archived error.
3. Locked account chip rail is hidden; read-only context label and `Out of <account>` / `Into <account>` accessible `aria-pressed` direction control render; counterparty rail excludes locked and archived accounts; Pay Card / Debt badge still appears for transfers into a liability.
4. Templates strip, template picker, and Save-as-template are hidden while account-scoped; global Quick Add still shows both editable account chip rails (on Transfer) and templates, with normal sticky behavior after an account-scoped close/submit.
5. All four account-scoped callers (hub Add, detail Add Entry, hub pay, detail pay) send `accountContext`; archived shortcuts remain disabled.
6. `AccountPassbookTable` shows Edit only when `onEditTransaction` is provided; desktop expanded rows and mobile expanded details call `onEditTransaction(row.transaction)` once without toggling expansion; mobile card has no nested interactive controls inside a real summary button preserving `aria-expanded`/`aria-controls`, focus rings, 44px targets below `lg`, and tabular money.
7. Account detail opens one `EditTransactionModal` for the row transaction; saving updates row, running balance, ending balance, and open reconciliation expected/difference in-session via context without reload; reopen and reload confirm persistence; derived transfer two-account ledgers and adjustment immutable fields/snapshots remain intact; disappearing filtered rows do not crash.
8. Archived account passbook Edit works while Add Entry stays disabled.
9. Both `View in Ledger →` links use `/transactions?account=<encoded>&month=all`; Ledger opens filtered to that account across all months and Edit works there as before.
10. Design/accessibility gates hold: Lavender Passbook tokens only (no raw palette/opacity dimming/`window.confirm`), focus trap/restore, Escape, 44px targets below `lg`, zero overflow at 320/390/768/1280 across Light/Twilight and reduced motion, zero console/page errors, no mid-number wrap.
11. No IDB/schema/sync/backup/CSV/SQL migration or bot contract change; docs/specs/version bump included in same checkpoint.

---

## 6. Verification

- Focused unit/component suites: `account-entry`, `QuickAddSheet`, `AccountPassbookTable`, `EditTransactionModal`, `passbook`, `reconciliation`, `accounts/detail/page`, `accounts/page`.
- Full gates: `npm test -- --runInBand`, `npx tsc --noEmit`, `npm run lint`, blank-env `npm run build`, `npm run check:version`, `npm run check:docs`.
- Targeted blank-env Playwright: `e2e/account-ledger-entry-edit.spec.ts` + `e2e/account-archive-hide.spec.ts` + `e2e/phase1-passbook-revamp.spec.ts` across `chromium` and `mobile`.
- Static-export Playwright: `e2e/account-ledger-entry-edit.spec.ts` via `npm run test:e2e:prod`.
- No SQL suites required (no migration/schema/sync change); none run.

### Recorded results (2026-12-31, `v0.40.0` rebased on `v0.39.0`)

- `npm test -- --runInBand`: **107 suites / 1373 tests passed** (re-run `QuickAddSheet.test.tsx` **88/88** after restoring PR #28 sticky-clear behavior).
- `npx tsc --noEmit`: clean; `npm run lint`: 0 errors / 0 warnings; `npm run check:version`: `0.40.0` consistent across 5 files; `npm run check:docs`: passed (migrations `001`–`022`, DB `v22`).
- Blank-env build: **13 static routes generated**, `out/sw.js` generated (`expense-tracker-shell-0.40.0-*`, 55 precached URLs).
- Targeted dev E2E (`quick-add-polish-pass` + `account-ledger-entry-edit`, chromium + mobile): **28/28 passed** (earlier `account-archive-hide` **4/4** passed before sticky-clear restore).
- Static-export E2E (`account-ledger-entry-edit` + `offline-app-shell`, production-chromium): **10/10 passed**.
- No SQL/staging/migration commands run (no IDB/schema/sync/migration change on top of `v0.39.0`).
