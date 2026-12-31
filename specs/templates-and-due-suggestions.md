# Spec: QuickAdd Templates & Due/Payday Suggestions (`v0.34.0`)

**Status:** ✅ Done locally (`v0.34.0`, IDB `v21`, local/reviewable migration `021`; QuickAdd masking/keypad refinements `v0.38.2` DD-126; `v0.39.0` DD-127–DD-128 terminology, picker close/focus/Escape/status, single-line chips with masked `title`, and searchable rails for ≥7 options — see [`quick-add-polish-pass.md`](quick-add-polish-pass.md))
**Scope:** Slice A (user-defined QuickAdd transaction templates) + Slice B (derived due/payday suggestions with explicit confirmation). **No silent or automatic ledger writes.**

---

## 1. Purpose

- Let users save frequent expenses, income, refunds, and transfers as **Quick Add templates** so a repeating entry is one tap away, with the amount (when included) always editable before saving.
- Surface **derived due/payday suggestions** from scheduled templates, Payout Plan paydays, and liability/installment billing cycles on Overview, with explicit **Review & Log** (prefilled QuickAdd confirmation) or **Skip** (reversible single-occurrence resolution). Nothing is written to the ledger without an explicit Save.

---

## 2. Data model (IDB v21, migration `021`)

### 2.1 IndexedDB stores (16 → 18 total)

| Store | Key | Purpose |
| --- | --- | --- |
| `transactionTemplates` | UUID | User-defined QuickAdd templates (`transaction_templates`, revision-synced) |
| `occurrenceResolutions` | UUID | Per-occurrence `logged` / `skipped` resolutions (`occurrence_resolutions`, revision-synced) |

Both are non-managed revision-protocol stores (`apply_revision_write`) and are not part of the six-table CSV replacement or the Expense Integration writer contract. `REENQUEUE_ORDER` covers **14 stores** (including both new stores); backup `BackupData` v2 exports/imports all 18 stores and defaults missing new arrays to `[]` for pre-v21 backups.

### 2.2 Types

```ts
type TemplateEntryKind = 'standard' | 'refund';
type TemplateCadence = 'monthly' | 'semi_monthly' | 'weekly' | 'biweekly';
type SemiMonthlyMode = '15_and_last' | '1_and_15';

interface TemplateSchedule {
  cadence: TemplateCadence;
  dayOfMonth?: number | null;        // 1..31 monthly (clamped to month length)
  isLastDay?: boolean;               // monthly last day
  semiMonthlyDays?: SemiMonthlyMode | null;
  anchorDate: string;                // YYYY-MM-DD; occurrences never precede anchor
  active: boolean;
}

interface TransactionTemplate {
  id: string; name: string;          // name 1..40, unique normalized per user
  type: 'expense' | 'income' | 'transaction';
  entryKind: TemplateEntryKind;      // refund only on expense; reconciliation forbidden
  amount: number | null;             // null = variable; positive centavo-quantized when set
  category: string; categoryId: string | null;
  fromAccount: string | null; toAccount: string | null; // transfer: both set, distinct
  description: string;               // 0..160
  feeAmount: number; feeCategory: string | null; feeCategoryId: string | null;
  schedule: TemplateSchedule | null;
  sortOrder: number;
  createdAt: number; updatedAt: number;
}

type DueSourceKind = 'template' | 'payout_payday' | 'liability_bill';
type OccurrenceResolutionStatus = 'logged' | 'skipped';

interface OccurrenceResolution {
  id: string;                        // UUID v4 PK (two devices may resolve same occurrence)
  occurrenceKey: string;             // deterministic, e.g. template:<id>:<YYYY-MM-DD>
  sourceKind: DueSourceKind; sourceId: string; dueDate: string;
  status: OccurrenceResolutionStatus; transactionId: string | null;
  resolvedAt: number; createdAt: number; updatedAt: number;
}
```

### 2.3 Pure modules

- **`src/lib/templates.ts`**: name normalization/validation, schedule normalization/validation (month-end clamping via `Math.min(day, daysInMonth)`; `anchorDate` floor), Phase 3 parity normalization (`refund` forces expense/no source/no fee; standard income requires destination/no source; standard expense requires source/no destination; fee only on standard transfer), reference inspection (archived/missing account/category), template → QuickAdd form conversion with inline recovery alerts, schedule summary formatter. Migration `021` mirrors these slot-level invariants as CHECK constraints; normalized-name uniqueness remains enforced by local CRUD/UI so LWW sync and backup restore cannot reject legitimate rows.
- **`src/lib/due-suggestions.ts`**: deterministic UTC occurrence expansion (calendar diffs honor year boundaries across Dec→Jan); window `[today - 14d, today + 7d]`; sources:
  1. `template:<templateId>:<YYYY-MM-DD>` for active scheduled templates.
  2. `payout-payday:<planId>:<payoutDate>` for Payout Plan cycles with income (`totalIncome > 0`); individual allocation `dueDay`s do not emit duplicate cards.
  3. `liability-cycle:<accountId>:<YYYY-MM>` at most one card per liability account/cycle, merging `Account.paymentDueDay` (preferred) / active `InstallmentBill.billingDay` fallback; expected amount = owed balance else installment monthly total; overpaid account with no active bills emits none.
- `resolveEffectiveOccurrenceMap`: `logged` beats `skipped`; tie-break `updatedAt DESC, id ASC`.
- Possible-match heuristic: same account/category/amount within ±3 days of `dueDate` for `Mark as logged` without creating a transaction; liability-card matches require a transfer into the liability account (not a same-amount purchase charge).
- `normalizeOccurrenceResolution` rejects malformed imported rows (`sourceKind` enum, non-empty `sourceId`, `YYYY-MM-DD` `dueDate`, `occurrenceKey` 1–160 chars) and downgrades `logged` rows missing a valid `transactionId` to `skipped` so the server CHECK/RLS contract cannot be poisoned by backup import.

---

## 3. Key decisions

| Decision | Choice |
| --- | --- |
| Sync vs local-only | Both new stores are synced revision-protocol tables (`transaction_templates`, `occurrence_resolutions`) with RLS, CHECK slot/status/revision/LWW triggers, `apply_revision_write` whitelist + create defaults, SELECT-only `authenticated` grants and fail-closed `021` prerequisites (`008/009/013/017/019/020`, missing-prerequisite scenarios tested). Migration `021` is local/reviewable only (unapplied to staging/personal at implementation). |
| Rollout ordering | Hosted production already on `020`: apply `021` **before** deploying `v0.34.0` client (`021` is backward-compatible with `v0.33.0`). A `v0.34.0` client hitting an unmigrated `020` server records `blockReason: 'upgrade'` without dropping queued templates/resolutions. Frozen staging stays `001`–`018`. |
| Template fields | Full Phase 3 parity (refund, transfer fee/category) plus optional schedule; amount optional (`null` = variable). |
| Cadences | Monthly (1–31/last day), Semi-monthly (`15_and_last` / `1_and_15`), Weekly, Bi-weekly; month-end clamping + `anchorDate` floor. |
| Due card placement | Full-width conditional `DueSuggestionsCard` directly below `OverviewHero` above the 12-col grid, only when current month has active or handled suggestions. Updated locked Overview order: **Hero → Due & Payday (conditional) → Budget/editor → Cash Flow Trend → Recent → Balance Sheet → Accounts → Breakdown**. No new Plan tab, Header pill, or BottomNav slot. |
| Confirmation & decoupling | `Review & Log` opens QuickAdd prefilled with `date: getToday()` + `suggestionContext` banner; `addConfirmedDueTransaction` atomically writes transaction + queue + occurrence resolution (updates existing skipped row if present; rejects already-logged `occurrenceKey` with `DuplicateOccurrenceError`). Payout/Installment checkmarks are not mutated. `Skip` stores `status: 'skipped'` only for that occurrence; Undo/Restore deletes resolution(s). |
| Template management | `Save as template` inline disclosure in QuickAdd (non-posting, stays open) + `Settings → Templates` (`/settings?section=templates`) with desktop table/mobile cards, keyboard reorder, ConfirmDialog delete, read-only lock, broken-reference warnings; QuickAdd shows template `ChipStrip` only when ≥1 template (first 8 + `All (N)` searchable picker). |
| Safety & privacy | Archived/missing account and missing category clear affected slot with inline `role="alert"`; category rename propagates to templates via `updateCategory`; `hideAmounts` masks every amount including aria labels; scope-locked read-only disables mutations with token disabled classes; no raw palette/opacity dimming; ≥44px controls below `lg`; focus/live-region/touch/reduced-motion compliance. **v0.38.2 (DD-126):** QuickAdd template strip/picker behavior is unchanged (picker close-on-select, chip wrapping, and search remain deferred); selecting a template with a non-empty amount keeps the amount masked until deliberate focus/keypad editing, and broken-template chips never widen/pan the scroll body (relative scroll track, combined `aria-label`, clipped scroll body) — see [`quick-add-ux-pass.md`](quick-add-ux-pass.md). **v0.39.0 (DD-127–DD-129):** `All (N)` picker selection closes/unmounts/clears search/resets scroll/announces `Selected template “<name>”.`/focuses per fixed-variable/desktop-compact rules; compact open focuses picker region not search; first Escape collapses picker restoring `All (N)`, second closes sheet; chips stay single-line truncated with `title` matching masked `aria-label` (full names in picker rows/Settings); Templates badges/options use `Expense`/`Income`/`Transfer` + `Refund`; From/To/Category rails gain leading Search trigger/panel at ≥7 options — see [`quick-add-polish-pass.md`](quick-add-polish-pass.md). |

---

## 4. Files

- New: `src/lib/templates.ts`, `src/lib/due-suggestions.ts`, `src/hooks/useTemplates.ts`, `src/hooks/useOccurrenceResolutions.ts`, `src/components/settings/TemplatesSection.tsx`, `src/components/summary/DueSuggestionsCard.tsx`, `supabase/migrations/021_templates_and_occurrence_resolutions.sql`, `specs/templates-and-due-suggestions.md`, plus tests (`templates.test.ts`, `due-suggestions.test.ts`, `idb-upgrade-v21.test.ts`, hook scope tests, component tests, `e2e/templates-due-suggestions.spec.ts`, `e2e/templates-due-manual-blocked.spec.ts`).
- Updated: `src/types/index.d.ts`, `src/lib/constants.ts`, `src/lib/idb.ts`, `src/lib/sync.ts`, `src/lib/sync-presentation.ts`, `src/context/QuickAddContext.tsx`, `src/components/forms/QuickAddSheet.tsx`, `src/app/settings/page.tsx`, `src/components/summary/MonthlySummaryCard.tsx`, `src/components/plan/{PayoutPlanBoard,PayoutColumnCard,InstallmentBillsPanel}.tsx`, `src/app/plan/page.tsx`, `scripts/seed-design-audit.mjs`, `scripts/check-supabase-schema.mjs`, `supabase/tests/*`, `e2e/*`, `playwright*.ts`, docs/specs/DESIGN/ARCHITECTURE_MAP.

---

## 5. Acceptance criteria

Mapped to Design Checker gates G1–G12:

1. **G1 Zero-overhead empty QuickAdd:** zero templates → no template strip; sticky footer fully in viewport at 320×640 & 390×844.
2. **G2 Save as template non-posting:** creates 1 template, 0 transactions/queue; announces via polite live region; sheet stays open; chip appears immediately without reload.
3. **G3 1-tap prefill:** chip fills type/entryKind/category/accounts/fee/note/optional amount; amount editable; editing draft never mutates stored template; submit follows sticky-defaults reset.
4. **G4 Broken refs:** archived/missing account or missing category clears only broken slot(s) with inline alert; Settings shows explicit warning badges.
5. **G5 Settings templates CRUD:** `/settings?section=templates` create/edit/reorder/delete (ConfirmDialog Cancel-first + scope re-check), responsive cards `<lg` / semantic table `lg+`, ≥44px targets ≥8px gaps, same-SPA QuickAdd refresh.
6. **G6 Zero silent writes:** opening/visiting/detaching/cancelling/Escape/Skip writes 0 transactions/queue entries.
7. **G7 Explicit confirmation:** Review & Log opens prefilled sheet with banner (`date=today`); only Save writes transaction + logged resolution atomically; moves to handled with Logged badge + live announcement without reload.
8. **G8 Idempotency:** double-submit or already-logged concurrent pull creates at most one transaction; duplicate surfaced as `role="alert"`; possible-match Mark as logged links existing transaction with 0 new transactions.
9. **G9 Reversible Skip:** writes only occurrence skipped; template/plan/bill untouched; Undo/Restore restores active.
10. **G10 hideAmounts:** zero unmasked `/₱\s?\d/` in DOM text/aria-label/title across QuickAdd chips/banner, Settings, Overview card, Plan badges; masked figures `****`.
11. **G11 Offline & read-only lock:** all flows work offline in local-only and authenticated outbox modes; `!isScopeVerified` disables all mutating controls with token disabled styles + read-only banner.
12. **G12 Visual/hygiene:** 1280/768/390/320 × Light/Twilight/System × default/reduced-motion: zero overflow, ≥44px targets & ≥8px gaps below lg, zero raw palette/opacity dimming, AA contrast, zero console/page/request errors, zero non-loopback requests, no raw internal keys visible.

---

## 6. Edge cases & verification

- Month-end/leap clamping (`2026-02-28`, `2028-02-29`, `2026-04-30`) and `anchorDate` floor.
- One liability cycle card per account per month; overpaid card with no active installments emits none.
- Auth scope transition resets hooks during render, closes sheet, invalidates open Confirmation dialogs.
- Two devices resolving same occurrence use distinct UUID PKs and converge `logged > skipped`; redundant skipped rows cleaned on mutation.
- Pre-021 server → `upgrade` block with queue intact; pre-v21 backup restores clean defaults.
- 12+ templates stress: long names wrap/truncate cleanly; large amounts nowrap; `All (N)` picker search works without growing QuickAdd fixed header/footer.

Verification: `npm run check:version`, `npm run check:docs`, `npx tsc --noEmit`, `npm run lint`, `npm test -- --runInBand`, `npm run test:expense-integration`, `npm run test:expense-migration-roles`, blank-env `npm run build`, `npm run audit:seed -- --reset`, targeted Playwright (`e2e/templates-due-suggestions.spec.ts`, `e2e/templates-due-manual-blocked.spec.ts`, `e2e/overview-redesign.spec.ts`, quick-add/accessibility/payout/accounts specs), `npm run test:e2e:prod`, plus independent code reviewer and rendered Design Checker matrix (fallback reviewers used during the 2026-12-30 checkpoint while Antigravity quota was exhausted).
