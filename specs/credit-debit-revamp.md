# Credit/Debit Passbook Revamp (Proposed)

Status: **Proposed architecture and phased plan — not implemented, not authorized for hosted migrations.**
Recorded: 2026-12-24. Owning repository: `mobile-expense-tracker`. Program coordination: Household Assistant
[`docs/implementation-plan.md`](../../../household-assistant/docs/implementation-plan.md) (workspace
"Continue Expense Tracker bot development").

This spec folds the product/accounting/design audit into the Expense Tracker bot development plan. It does not change
the implemented app (`0.23.3`, IndexedDB v16), the isolated Expense Tracker pilot/writer, the frozen
`homelog-expense-staging` project (migrations `001–013` applied, `014–015` unapplied), or any `R4`–`R8` release gate.
`P1`–`P3` and `HS-01`–`HS-09` evidence remains as recorded in Household Assistant.

## 1. Purpose

The current app is a flat 7-column spreadsheet port: every account is untyped, every transaction is a positive scalar
moving linearly between accounts, and the ledger has no running balance. That creates four product gaps:

1. Credit cards, BNPL and loans look like negative cash accounts; a single `TOTAL` row hides spendable cash beside
   payable debt, and internal transfers inflate total inflow/outflow.
2. Moving money to savings through an expense category with `hasDestinationAccount` counts as both a savings transfer
   and an expense, making high-saving months look like deficits.
3. There is no account-perspective Debit/Credit or In/Out passbook view with running balance, and no first-class
   refund, transfer fee or reconciliation adjustment.
4. Mobile hides planned budgets (`hidden md:block`), budget saving omits the month, reconciliation colours invert
   shortage/surplus and strips minus signs, navigation reloads the page, and the visual system uses alarm red for all
   normal spending.

Goals: a typed asset/liability ledger with credit-card and savings semantics, a read-only passbook statement with
running balance, complete entry semantics (refund, fee, adjustment), mobile-visible budgets, and a calm, intentional
UI. Non-goals: multi-currency, bank feeds, double-entry journal tables, hosted deployment or new external services.

## 2. Architecture decisions

### D1. Keep one signed asset-perspective ledger

Existing `transactions` rows stay the single source of truth: positive `amount`, `type` in
`income | expense | transaction`, `fromAccount`, `toAccount`, `category`, `date`, soft-delete/updated timestamps.
`ending = starting + inflow - outflow` remains the canonical account calculation, with positive = value owned and
negative = amount owed. UI renders liabilities as `Amount Owed = max(0, -endingBalance)` and shows a positive
liability balance as a credit/overpayment balance. This avoids a double-entry rewrite and preserves the bot/writer
contract and sync shape.

Amounts remain numeric PHP in storage for compatibility; every new calculation quantizes through a shared centavo
helper (`Math.round(value * 100)`) and never mixes unrounded floats. No stored running balances.

### D2. Typed accounts, grouped presentation

Add to `accounts` (Phase 2, IDB v17, Supabase migration `016`):

- `accountClass`: `'asset' | 'liability'` (required after migration; legacy rows default `'asset'`)
- `accountType`:
  - asset: `cash | bank | ewallet | savings | investment | receivable | other`
  - liability: `credit_card | bnpl | loan`
- Optional liability metadata: `creditLimit`, `statementDay`, `paymentDueDay` (1–28, nullable).
- Legacy accounts migrate to `{ accountClass: 'asset', accountType: 'other' }` and stay in spendable/liquid totals
  until the user classifies them.

Dashboard separates:

- **Spendable cash**: `cash | bank | ewallet | other` asset balances (positive only).
- **Savings & investments**: `savings | investment | receivable` asset balances.
- **Credit & payables**: sum of negative liability balances as positive "owed"; card utilization = owed / limit.
- **Net worth**: sum of all signed ending balances.

A liability's `startingBalance` is stored signed asset-perspective (negative = owed). The editor asks for
"Amount owed" for liabilities and signs it on write. Credit limit must be > 0 when present.

The existing `TOTAL` row is not used as net worth or spendable cash. Per-account inflow/outflow may include internal
transfers, but `TOTAL` inflow/outflow and monthly income/expense summaries exclude internal transfers and savings
moves; show a memo/footnote for internal transfers.

### D3. Credit cards and card payments use existing transfer semantics

- Credit card purchase: `type='expense'`, `fromAccount=<credit_card>`, `category=<expense category>`. Card balance
  becomes `-850`, Dining budget spends `850`, net worth drops `850`, spendable cash is unchanged.
- Pay card: `type='transaction'`, `fromAccount=<bank/cash>`, `toAccount=<credit_card>`, `amount=850`. Bank balance
  drops `850`, card signed balance rises `+850` (owed decreases), no income/expense/budget entry. The account card
  screen offers one-tap **Pay Card**, prefilled as this transfer.
- Credit-card refunds and fees are Phase 3 entries; do not approximate them with income until then.

No new transaction type is introduced, so `/expense` and the current writer remain valid for credit-card accounts.

### D4. Savings/investment moves are transfers, not expenses

Retire the `category.hasDestinationAccount` behavior.

- New entries use `type='transaction'` from the funding asset to the savings/investment asset; the optional category
  is a label/goal tag only and is not an expense category.
- Phase 2 migrates historical rows where `type='expense'` and `toAccount` is non-null to `type='transaction'`
  (preserving the category label), so monthly spending and budget usage no longer include savings moves. This
  intentionally changes historical monthly expense totals; show a one-time migration note in release notes/UI.
- Keep tolerant reads for legacy CSV/import records carrying `hasDestinationAccount`; stop writing new flags.
- Monthly summary reports `Inflow − True Spending − Saved` as unallocated cash; a savings goal can be tracked from
  transfers into `savings | investment` accounts without counting them as spending.

### D5. Refunds are contra-expenses (Phase 3)

Add `entryKind` to `transactions` with values `standard | refund | reconciliation_adjustment` (default `standard`).
Keep `type` in the existing three-value enum so old clients and RPC checks remain compatible.

- Refund: `type='expense'`, `entryKind='refund'`, `category=<expense category>`, `toAccount=<asset or credit card>`,
  `fromAccount=null`; amount credits the destination account (for a card, reduces owed) and subtracts from that
  category's spending. It is excluded from income and never inflates monthly earnings. Net category spend may be
  negative (show "net refund/credit"); do not clamp silently.
- Validation and aggregation must branch on `entryKind` before `type`. Entry-kind-aware client, writer RPCs,
  `/summary`, `/transactions`, CSV/backup and bot rendering ship together under a contract change; no partial rollout.

### D6. Transfer fees are atomic on the transfer row (Phase 3)

Add `feeAmount` (nonnegative, default 0) and `feeCategory` (expense category) on `transactions`. For a transfer with a
fee:

- source account delta = `-(amount + feeAmount)`;
- destination account delta = `+amount`;
- monthly expenses/budget usage includes `feeAmount` under `feeCategory`.

The fee lives on the same row as the transfer, so one sync-queue entry, one `apply_managed_write` call and one receipt
still commit it atomically. UI offers a one-tap `+ Fee` field; a fee requires an existing expense category and never
creates a category implicitly. Existing rows default `feeAmount=0`.

### D7. Reconciliation adjustments are explicit entries (Phase 3)

Add an explicit "Post adjustment" action in the Reconcile drawer that writes one standard transaction with
`entryKind='reconciliation_adjustment'`, using existing direction fields (`expense`/`fromAccount` for a shortage,
`income`/`toAccount` for a surplus), `category=null`/system adjustment label. It changes the account balance and
passbook running balance but is excluded from monthly income/expense and budget usage, and appears tagged as an
adjustment in the ledger. No direct balance overwrite; every balance change remains traceable and synced.

Presentation sign rule: `difference = current − expected`; positive = surplus (emerald/inflow), negative = shortage
(amber/crimson/outflow). Remove the inverted colour and fix `Math.abs` sign stripping in summary rows.

### D8. Passbook presentation is derived, never stored

A pure selector computes a per-account statement:

- Order chronological `(date ASC, createdAt ASC, id ASC)`, include an opening-balance row from
  `startingBalance + prior deltas`, then render newest-first with each row's running balance.
- A transfer appears as an outflow row in the source account statement and an inflow row in the destination account
  statement; the global ledger shows each transaction once.
- Default consumer column labels are **`OUT (-) | IN (+) | Balance`** (or account-appropriate equivalents:
  credit card `Charge (owes +) | Payment (owes -) | Owed`). Optional accounting mode may display
  `Debit | Credit | Balance` with an explicit legend/definition per account class; mapping lives in one
  presentation module and is covered by unit tests. The default label mode is an open decision (§7).

This requires no schema change and ships in Phase 1 for existing accounts.

### D9. Budgets are shared by every viewport and keyed to the selected month

Phase 1 extracts one budget-progress selector/component used on mobile and desktop:

- Always load month-specific budget targets, falling back to global defaults, and always pass the selected `month`
  when saving (fixes the current overwrite/omission bug).
- Guard zero/empty months (`maxAmount === 0` produces 0% width, never `NaN`).
- Preserve signed differences and render all normal in-budget spending in primary ink, reserving crimson for true
  exceptions (over budget, deficit, reconciliation shortage), amber for 80%+ pacing, jade for inflows/credits, and
  plum for revolving debt.

Category identity: transactions and budget targets currently reference category names. Phase 3 introduces
`categoryId` references (with legacy name fallback for CSV/import and unmatched rows), because refunds and safe
category renames require stable identity. This is the highest-risk migration item and may be its own checkpoint
inside Phase 3.

### D10. Sync, writer and bot compatibility gates

- **Single-row atomicity**: every new field stays on an existing managed row; never split one user action across two
  synced rows. Update `FIELD_MAP`, outbox payloads, revision fingerprints, `apply_managed_write`,
  `replace_user_dataset`, dataset replacement ID retention, CSV import/export and backup/restore together.
- **Additive migrations**: new columns are nullable/defaulted so old clients and the current hosted writer remain
  compatible; update explicit column grants for `expense_integration_login` and RLS tests if required.
- **Migration numbering**: Phase 2 is Supabase migration `016`; Phase 3 follows (`017+`). None is applied to
  `homelog-expense-staging` (frozen at `001–013`); migrations `014–015` also remain unapplied.
- **Bot contract**: Phase 1 changes no API. Phase 2 may add optional account-type metadata to discovery additively;
  `/expense`, `/summary` and `/ledger` must keep working unchanged and be re-exercised against the disposable writer.
  Phase 3 changes `/summary` and `/ledger` semantics for refunds/fees/adjustments and requires the
  `contract-change` skill: update Household Assistant `docs/integrations.md`, the Expense Tracker integration spec,
  writer RPCs, acceptance criteria, and bot rendering/tests together before any deployment.
- Existing pilot/writer tests remain green; no personal ledger, production credential or deployment is authorized.

## 3. Revised phased plan

### Phase 0 — Plan lock (docs only)

- Resolve §7 decisions with the operator.
- Record the approved scope per phase; keep this spec as the single revamp plan and link it from the program
  implementation plan.
- Establish baseline bug evidence for mobile budgets, reconciliation sign/colour and missing month parameter.

Exit: decisions recorded; no code or schema changes.

### Phase 1 — Safe UX/design revamp, passbook view and bug fixes (no schema/sync/bot change)

Scope:

- Information architecture: `Overview` (`/`), `Accounts` (`/accounts`, `/accounts/[id]`), center `+` Quick Add
  bottom sheet, `Ledger` (`/transactions`), `Plan` (budgets + `/payout`), Settings via header gear; make Balances
  (Reconcile inside account detail) and Stocks reachable inside Accounts, remove hidden `localStorage` tab toggles;
  unify header/main max width; client-side navigation without full reload; preserve selected month.
- Mobile budgets: shared Planned/Actual/Difference views, month parameter fix, zero-amount guard.
- Reconciliation display: correct sign/colour semantics; no adjustment write yet.
- Passbook ledger and account statements with running balance and chosen label mode; fix `Math.abs` sign stripping;
  fix "No description" headline emphasis in mobile rows.
- Quick Add: full-height numeric keypad, inline `+`/`−` math, 1-tap account/category chips, reviewed sticky-default
  behaviour (see §7).
- Visual system: Plus Jakarta Sans UI + JetBrains Mono tabular amounts, calm semantic colours, clearer hierarchy.
- Docs: update `DESIGN.md`, `specs/project-spec.md`, relevant feature specs and `specs/README.md`; version bump.

Exit criteria: IDB remains v16 and Supabase schema unchanged; Jest unit tests, `npx tsc --noEmit`, `npm run lint`,
build pass; targeted Playwright journeys on desktop and narrow phone cover budgets, passbook, navigation, Quick Add
and reconciliation colours; no bot/writer API change.

### Phase 2 — Typed accounts, asset/liability model and savings transfers

Scope:

- Schema: IDB v17 + Supabase migration `016` for account class/type/liability metadata; update types, CRUD,
  sync transforms, managed-write/replace RPCs, dataset replacement, CSV import/export, backup/restore, grants and
  migration/rollback tests.
- UI/calculations: segmented Assets vs Liabilities, Spendable Cash, Credit Owed/limit/utilization, Net Worth,
  account detail with card cycle metadata, 1-tap Pay Card transfer, savings/investment transfers and goal summary.
- Migration: backfill legacy accounts to `asset.other`; convert `expense`+`toAccount` rows to `transaction` with
  one-time notice; retire `hasDestinationAccount` writes.
- Integration: additive discovery metadata if adopted (contract-change); prove old/new client/writer compatibility;
  `/summary` and `/ledger` behavior unchanged; no hosted migration applied.

Exit criteria: v16→v17 migration preserves every record and balance; credit-card purchase/payment and savings
transfer acceptance cases pass in isolated tests; disposable PostgreSQL expense-integration, migration-role and
staging-db tests pass; bot pilot suite passes with credits cards; staging remains frozen.

### Phase 3 — Refund, transfer fee, reconciliation adjustment and category identity

Split into independently reviewable checkpoints; all share one contract change:

- 3A Schema/idempotency: IDB v18 + Supabase migration `017+` for `entryKind`, `feeAmount`, `feeCategory`,
  `categoryId` (transactions and budget targets) and adjustment representation; update RPCs, fingerprint receipts,
  grants, CSV/backup/replacement; migration tests.
- 3B UI/domain: Refund/Reimbursement toggle, `+ Fee` on transfers, "Post adjustment" in Reconcile, category rename
  safety, net-spend/budget/savings calculations.
- 3C Integration/bot: update integration HTTP/SQL routes (`/summary`, `/transactions`, discovery/validation) and
  Household Assistant `/summary`, `/ledger`, pickers and rendering; update `docs/integrations.md`, acceptance
  criteria, pilot integration tests, and `contract-change` review.

Exit criteria: refund nets category without inflating income; credit-card refund reduces owed; fee is atomic on one
row; adjustment excluded from budgets and audit-visible; bot tests cover new entry kinds; no hosted migration or
deployment without separate operator approval.

## 4. File map (expected affected areas, not yet edited)

- Phase 1: `src/app/**` (overview/accounts/ledger/plan/settings routes), `src/components/**` (layout, summary,
  ledger/passbook, forms, accounts), `src/lib/aggregations.ts`, `src/lib/reconciliation.ts`, `src/app/globals.css`,
  `src/lib/validation.ts` (if Quick Add changes), `e2e/**`, Jest tests, `DESIGN.md`, `specs/**`.
- Phase 2: `src/types/index.d.ts`, `src/lib/idb.ts`, `src/lib/sync.ts`, `src/lib/dataset-replacement.ts`,
  `src/lib/aggregations.ts`, `src/lib/reconciliation.ts`, `src/lib/csv-import.ts` / export, `src/lib/backup*`,
  account/settings forms, `supabase/migrations/016_*.sql`, `server/**`, `scripts/staging-db.ts`, tests.
- Phase 3: above plus `src/lib/ledger*`, transaction form/ledger/reconcile components,
  `supabase/migrations/017+_*.sql`, `server/expense-integration.ts` and routes, `specs/expense-integration.md`,
  Household Assistant `src/household_assistant/expense.py`/`pilot.py` and docs `integrations.md`, `acceptance.md`.

## 5. Acceptance criteria (proposed)

| ID | Criterion |
| --- | --- |
| REV-01 | Mobile (`<768px`) shows planned, actual and difference for every budgeted category using the selected month; saving a budget writes that month's target; empty months never render `NaN` widths. |
| REV-02 | Every `₱` amount, running balance and date uses tabular monospace; normal in-budget spending is primary ink, not error red; crimson only flags true exceptions. |
| REV-03 | An account statement shows chronological running balance from opening balance through every transaction in `(date, createdAt, id)` order; transfers appear once per affected account; backdated edits recompute all later balances; no running balance is stored synced data. |
| REV-04 | Reconcile shows surplus green/emerald and shortage amber/crimson with signed differences; `Math.abs` never strips a negative sign; Phase 3 adds an explicit traced adjustment row. |
| REV-05 | Typed asset/liability accounts compute Spendable Cash, Credit Owed/limit/utilization and Net Worth; a card purchase hits the expense category and increases owed without changing spendable cash; Pay Card reduces cash and owed with zero income/expense/budget entry. |
| REV-06 | Savings/investment transfers increase destination assets and count as Saved, not spending; legacy `expense`+`toAccount` rows are migrated and reported consistently with a migration notice. |
| REV-07 | A refund reduces net category spending and credits the destination asset/card without counting as income; a transfer fee debits source by amount+fee, credits destination by amount, and expenses only the fee atomically; reconciliation adjustments affect balances only and stay out of budgets/income. |
| REV-08 | IDB v16→v17/v18 migrations, Supabase `016`/`017+` migrations, CSV import/export, dataset replacement and managed-write/replace RPCs preserve IDs, grants, generation fences and existing bot writer routes; old and new clients/writer interoperate additively where claimed. |
| REV-09 | Existing `/expense`, `/summary`, `/ledger`, receipt/duplicate/restart/replacement and cross-user test suites pass before and after each applicable phase; Phase 3 contract-change updates bot behavior and acceptance evidence together. |

## 6. Risks and controls

- **Historical reporting change** from reclassifying savings rows: one-time UI/release note and migration test;
  keep original fields recoverable via backup.
- **Float rounding** in PHP amounts: shared centavo helper and exact-centavo integration tests.
- **Cross-device migration** with old clients: additive default columns; keep legacy fields readable; run stale
  generation/replacement/concurrent-write tests; do not deploy new schema to staging.
- **Bot semantics drift** for refunds/fees/adjustments: Phase 3 is blocked on contract-change updates; until then
  existing `/expense` creates standard expenses only.
- **Scope creep**: category UUIDs and card statement-cycle extras are checkpointed inside Phase 2/3, not mixed into
  Phase 1.

## 7. Bot workstream (Household Assistant)

The bot stays a narrow, sender-bound Telegram front end. The Expense Tracker app owns ledger, account,
budget and balance calculations; the bot owns Telegram choice/confirmation/receipt UX and never reads the ledger
database directly. The revamp adds **no new bot write commands**: `/transfer`, `/paycard`, `/refund`, `/fee` and
`/adjust` are not proposed here. Complex corrections, reconciliation adjustments and account cycles stay in the PWA.
Any later command needs its own contract-change, confirmation design, receipt/idempotency path and acceptance tests.

| Phase | Bot/API work | Contract impact |
| --- | --- | --- |
| **Phase 1** | None. `/expense`, `/summary`, `/ledger`, `/status`, `/cancel`, `/recheck`, natural-language parsing and receipts keep their current behavior. Run the existing Household Assistant test suite as regression proof; no bot release is required for the UI revamp. | None |
| **Phase 2** | Keep `POST /api/integrations/v1/expenses` body identical and prove it can charge a liability account (`from_account_id` = typed credit card; still no `to_account_id`). Optionally add additive discovery fields `account_class` and `account_type` to `GET /accounts` (same generation semantics) so the bot picker and confirmation can show `BPI Visa (Credit card)` and "increases amount owed" without changing choice ownership or duplicate-label handling. `/summary` needs no response-schema change: migrated savings rows become stored type `transaction` and are already excluded from expense totals; target-owned summary math must stay aligned with the new client budget calculations. `/ledger` already renders stored `transaction` as transfer. | Additive contract update in `docs/integrations.md` §5.1/§5.3 and `specs/expense-integration.md`, plus writer/HTTP tests; no new route or receipt semantics. |
| **Phase 3** | **Contract-change required before implementation.** Update target `GET /summary` so net spending includes standard expenses and transfer fees and subtracts refunds, while excluding reconciliation adjustments, income and internal/savings transfers; keep existing `spent`/`planned`/`difference` fields and add only additive breakdown fields if needed. Update `GET /transactions` items to expose `entry_kind`, `fee_amount`/fee category and adjustment identity, keep keyset `(date, id)` paging, and define bot `/ledger` rendering: refund tagged as a credit to the account against its expense category (not income), fee tagged on the transfer row, adjustment tagged and excluded from spending. `POST /expenses` stays standard-expense-only and never creates refunds, fees or adjustments. Update bot `/summary` and `/ledger` formatting, filters and tests together. | Full `contract-change`: Household Assistant `docs/integrations.md` §5.1, §5.3, §5.6, §5.7, bot `/summary` and `/ledger` handlers/tests, Expense Tracker integration spec, `014`/`015` query parity (or successor migrations `017+`) and acceptance criteria. |

Bot release gates are unchanged by this revamp: `HS-09` live 1-sender staging-bot HTTPS delivery and staging PWA
cloud-to-device re-sync passed on 2026-12-24, while the second live Telegram sender, `HS-08` teardown decision,
`R4` Pantry Plan standalone acceptance and `R5`–`R8` remain open as recorded in Household Assistant. Migrations
`014–015` remain unapplied on `homelog-expense-staging`; new Expense Tracker migrations for Phases 2–3 must not be
applied there or to any hosted database until separately approved. Phase 2–3 integration and bot proof runs locally
against disposable PostgreSQL, the loopback writer and simulated Telegram transport only; live Telegram staging is
not authorized by this plan.

## 8. Open decisions for operator confirmation

1. **Start gate**: approve Phase 1 implementation now (recommended, independent of bot/schema work), or authorize
   Phase 1+2 together? Phase 3 remains separately gated on contract-change.
2. **Navigation**: confirm Overview / Accounts / center Quick Add / Ledger / Plan plus header Settings, with
   Balances and Stocks under Accounts and Payout under Plan.
3. **Passbook labels**: default consumer `OUT (-) / IN (+) / Balance` (with credit-card `Charge/Payment/Owed`) with
   optional accounting `Debit/Credit` toggle (recommended), or always show explicit `Debit/Credit` with a legend?
4. **Quick Add sticky description**: current spec intentionally keeps description sticky; the audit proposes
   clearing it. Keep sticky persistent fields (type/category/account) and clear note after submit, or keep all
   sticky defaults as-is?
5. **Savings migration**: accept that historical months will report lower expenses after savings moves are
   reclassified to transfers (recommended), or preserve old totals behind a legacy view?
