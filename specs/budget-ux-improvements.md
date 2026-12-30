# Budget UX Improvements & Design Decision Register

**Status:** Implemented locally at `v0.35.0` (2026-12-30) — Lead verified; see §7 verification record. **v0.35.1 follow-up (DD-112/DD-113):** see [`ux-quality-pass.md`](./ux-quality-pass.md) for all-dirty-scope saves/combined status/partial-failure retry, differing-only `Copy last month` dirty tracking, heading focus ring, compact sticky footer geometry, and unfocused hidden-input masking.
**Target version:** `v0.35.0` (minor feature bump; no IndexedDB/schema/sync/writer change)
**Owner repo:** Expense Tracker (`budget-tracker/mobile-expense-tracker`)

---

## 1. Purpose

Close the 2026-12-30 Design Checker budget review findings and add a durable
design-decision record so later reviews do not silently reverse accepted design
choices. The changes are presentation, editing workflow, and local budget-target
scope selection over the existing hybrid `budgetTargets` model (`month: null`
global default + `month: "YYYY-MM"` override). No new store, migration, RPC,
bot contract, or network boundary is introduced.

The review found:

1. The UI only writes month-scoped targets even though the persistence contract
   supports global defaults and per-month overrides. Users must re-enter every
   category each month.
2. The summary's green net difference hides an over-budget category and
   unbudgeted spending.
3. Overview and `/plan` have two divergent budget editors. `/plan` appends the
   editor above the still-rendered watchlist and loses focus when the Edit button
   unmounts.
4. Rows repeat the same facts (`spent / planned`, bar, `% used`, signed
   difference, badge), and unbudgeted rows add a fourth signal (`No target set`).
5. Over-budget progress bars expose `aria-valuenow=100` through capped width.
6. Titles/months repeat, `/plan` desktop rows have wide eye travel, and inactive
   row defaults differ between Overview and `/plan`.
7. Status text is missing (`90%` alone, `On track` implicit), and raw number
   inputs show `0`/`3000` rather than the formatted currency language of the app.
8. Pacing is not time-aware (fixed 80% threshold only).

---

## 2. Hard constraints and superseded decisions

Read these before editing:

- [DESIGN.md](../DESIGN.md) — tokens, typography, touch targets, shared rules.
- [DESIGN_DECISIONS.md](../DESIGN_DECISIONS.md) — new authoritative
  decision register (created in this checkpoint). Update it whenever a decision
  is accepted or superseded.
- [ARCHITECTURE_MAP.md](../ARCHITECTURE_MAP.md) — route/component ownership and
  verification map.
- [budget-target-persistence.md](./budget-target-persistence.md),
  [overview-redesign.md](./overview-redesign.md),
  [overview-trend-charts.md](./overview-trend-charts.md),
  [ui-ux-accessibility-revamp.md](./ui-ux-accessibility-revamp.md).

**Non-negotiable invariants:**

- Preserve the locked Overview DOM order and desktop pairing:
  `Hero → Due & Payday (conditional) → BudgetWatchlist/editor → CashFlowTrendChart
  → RecentTransactionsStrip → BalanceSheetSummary → AccountsSnapshot →
  CategoryBreakdown`. Only the Budget slot internals change.
- Preserve `MonthlySummaryCard` as the single Overview orchestrator and
  `BudgetWatchlist` as the shared presentational component for `/` and `/plan`.
- Preserve scope/generation fences, `hideAmounts` masking, `.tabular-money`
  currency rendering, no raw Tailwind palette utilities, AA token contrast,
  reduced-motion behavior, ≥44px touch targets below `lg` with compact desktop,
  no wrapper opacity dimming on inactive rows, and `<Suspense>`/static-export
  safety.
- No IndexedDB version bump, Supabase migration, sync/store payload change, or
  event/bot contract change. `month: null` targets already exist in the model and
  the managed sync path.
- Preserve amount/ARIA semantics for refunds, fees, and reconciliation exclusion
  from `buildBudgetProgress`.
- No silent writes: Copy last month and scope switches only edit drafts; Save is
  explicit.

**Known conflicts this plan resolves (record in the register):**

| Existing decision | Conflict | Resolution |
| --- | --- | --- |
| `budget-target-persistence.md` §2.1: editor reads effective target and updates override → global default → creates global default | Actual UI always saves a month-scoped override; the written behavior was never implemented as specified | Supersede the implicit behavior with an explicit per-editor scope choice (`This month` override vs `Monthly default`) and source badges; update the old spec with a superseding note |
| Overview editor replaces the watchlist in place; `/plan` appends its editor | Two editors with different field sets, focus behavior, and save semantics | Extract one shared editor used by both routes; it replaces the watchlist on both. Overview keeps heading focus; `/plan` gains the same focus/restore behavior |
| `/plan` shows all inactive categories (`showAllByDefault`); Overview collapses them | Inconsistent default between routes | Collapse inactive rows by default on both routes; the existing `Show N inactive categories` toggle remains |
| v0.32.0 mobile summary stacks 1-column at base, `sm:grid-cols-3`, with left-aligned Difference | New summary semantics (`Left`/`Over`) and vertical compact rows | Supersede the summary layout/semantics; keep no-truncation, no ellipsis, and 320px legibility |
| `BudgetWatchlist` summary shows signed `Difference`; `BudgetWatchlist` progressbar uses capped `aria-valuenow` | Misleading total and incorrect over-budget announcement | Supersede with `Left`/`Over` + exception line and real over-budget ARIA values |
| Overview-only health pills and alert-first ordering; `/plan` default order/no pills | Intentional prior decision; not reversed here | Keep as-is; document as accepted |
| Broad Overview density reduction (accounts/breakdown collapse) | Conflicts with locked Overview order and this slice | Explicitly deferred, outside scope |
| 100% spent is `warn` in `buildBudgetProgress` | Displaying `Near limit` at 100% is inaccurate | Keep status/threshold contract; warn badge reads `At limit` when `percentUsed >= 100`, otherwise `Near limit` |

---

## 3. Design governance deliverable

Create [DESIGN_DECISIONS.md](../DESIGN_DECISIONS.md) as the authoritative
register of accepted design/UX decisions (statuses: `Accepted`, `Superseded`;
each entry has ID, date, scope, decision, rationale/evidence, supersedes /
superseded by, and source references). Seed it from the existing documented
decisions in `DESIGN.md` and the feature specs, including the entries listed in
the conflict table above, and add the new decisions from this plan.

Then wire the mandatory read-first path in:

- `AGENTS.md` — a HARD RULE section: before any design/UX review or change, read
  `DESIGN.md` and `DESIGN_DECISIONS.md`; check conflicts before proposing
  or implementing; never silently reverse an `Accepted` decision — record a
  superseding entry with rationale and user approval. Design Checker findings
  must cite the applicable decision ID when recommending a supersession.
- `DESIGN.md` — top banner linking the register and stating the read order;
  add a concise v0.35.0 budget UX section (or update existing budget notes).
- `docs/design-audit.md` — §0 mandatory preflight: read `DESIGN.md`,
  `DESIGN_DECISIONS.md`, and the feature specs relevant to the route before
  launching the harness; list conflicts with active decisions first.
- `ARCHITECTURE_MAP.md` and `specs/README.md` — link/index the register and
  feature spec; add `DESIGN_DECISIONS.md` to `scripts/check-docs.mjs` `LINK_DOCS`.
- `scripts/check-docs.mjs` — ensure the new register/spec links resolve if they
  are added to `LINK_DOCS`; at minimum run `npm run check:docs`.

Note: the external Paseo Design Checker profile prompt should also reference the
register; the repo instructions above are the durable contract for all agents
working in this repository.

---

## 4. Behavior specification

### 4.1 Shared `BudgetEditor` (Overview + Plan)

Create `src/components/summary/BudgetEditor.tsx` (name may be adjusted; keep it
co-located with `BudgetWatchlist` or export from summary) as the single editor
used by `MonthlySummaryCard` and `/plan?tab=budgets`.

Required behavior:

- Heading: `h2` text `Budget Targets`, subtitle `Monthly targets for
  {monthLabel}` (single month mention in the editor; remove duplicate month
  subtitles elsewhere). Heading is focusable (`tabIndex={-1}`) and focused when
  the editor opens normally.
- Scope control: an accessible segmented/group control with two buttons
  `This month` and `Monthly default` (`aria-pressed` or equivalent radio group).
  - Default scope is `This month` for the selected month.
  - `This month` drafts initialize from the selected month's effective targets;
    saving writes `setBudgetTarget(category, amount, monthStr)` for changed rows.
    Clearing a row that inherits a global default saves an explicit `0`
    month override to suppress that default (what the hybrid model requires);
    it keeps an `Override` badge with a blank input.
  - `Monthly default` drafts initialize from global defaults (`month: null`);
    saving writes `setBudgetTarget(category, amount)` (undefined month) for
    changed rows.
  - Keep separate drafts for both scopes so switching scope does not discard
    unsaved input in the other scope.
  - Helper copy explains: monthly defaults apply to months without an override;
    a month value saves an override for the selected month.
  - Each row shows its current source at a glance: `Default` (global target
    applies), `Override` (month-specific target exists), `Not set` (no target).
    Use neutral tokens; do not add colors not in the token system.
- Rows: all expense budget rows (`budgetSummary.rows`, including categories with
  extra/legacy names that have transactions/targets), category label + spent
  this month context (`Spent this month: ₱X`), source badge, and currency input
  prefixed with `₱` using shared `Input` styling.
  - Inputs show blank for zero/unbudgeted targets (not `0`), raw numeric editing
    stays usable, `step="0.01"`, `min="0"`, `inputMode="decimal"`, id/label/aria
    label per row (`${category} budget target`; keep `htmlFor` association).
    **v0.35.1 clarification (DD-113):** under `hideAmounts`, unfocused inputs
    render an empty value with a `****` placeholder and no raw target in DOM
    text/value; focus reveals the draft for editing, blur re-masks, and saving
    uses the draft state.
  - Blank or `0` = no budget target in that scope. Invalid/negative/non-finite
    input produces an inline `role="alert"` message naming the category and
    keeps the editor open. Validation must run before any parent write.
- `Copy last month` action (in `This month` scope only): copies the previous
  calendar month's effective banners (global defaults + overrides) into the
  month drafts without saving; disabled while saving. It must work across year
  boundaries (January copies December) and respect category resolution
  (`buildBudgetProgress` precedence). Label clearly that it only fills the form.
- Saving:
  - Footer shows draft total and change count / delta versus current scope
    totals; total uses `formatSignedPhp`/`.tabular-money` and respects
    `hideAmounts` (`****`).
  - Actions: `Cancel` (ghost) and `Save Budgets` (primary). Only changed rows
    are sent. Saving zero/blank when no target exists does not create a zero
    target row; saving zero over an existing target updates it. Exception: in
    `This month`, clearing a row that inherits a global default creates an
    explicit zero month override (suppresses the default for that month); the
    editor shows `Override` because a month target exists at `0`.
  - `Save Budgets` shows saving/disabled state; errors show inline `role="alert"`
    and keep the editor open; success closes the editor and shows a polite
    status message: `Saved N budget target(s) for {monthLabel}.` or `Saved N
    monthly default target(s).`; no-change save closes and reports `No budget
    changes to save.`
  - Scope/generation fencing stays in the parent (re-check before every write
    like current Plan; no write after scope change). Overview and Plan share the
    same behavior; remove the divergent inline editors.
  - **v0.35.1 clarification (DD-112):** Save writes all dirty scopes in deterministic order (`This month`, then `Monthly default`) with a combined status (e.g. `Saved 1 budget target for December 2026 and 1 monthly default target.`), validates both scopes before any write, and closes only after all succeed. Partial failure keeps the editor open with `role="alert"`, preserves drafts, refreshes persisted targets, and retries only still-unsaved changes without double-writing persisted rows. `Copy last month` marks only rows whose copied value differs from the current scope value dirty.
- Sticky footer on mobile: fixed/sticky action bar stays visible within the
  editor card, sits above the mobile BottomNav and safe-area inset, does not
  cover inputs, and remains usable at 320×640 and 390×844. Footer may use
  `position: sticky; bottom: ...` with appropriate offset or an equivalent
  bounded-scroll pattern; verify no overlap with BottomNav.
- Focus management: open focuses heading (or the target category input when
  opened via `Set budget`); Cancel/Save restores focus to the `Edit Budgets`
  button; Escape is not required for an inline form, but no focus trap should
  trap keyboard users inside the editor.
- Both Overview and `/plan?tab=budgets` replace the watchlist with the editor
  while editing (one card in the same slot). Editing state must not render a
  duplicate watchlist below on Plan.

### 4.2 `Monthly Budget` watchlist

Rename the visible component heading and section accessible name from
`Budget Watchlist` to `Monthly Budget` (keep `BudgetWatchlist` file/export name
if minimizing churn). Remove the card's duplicate `monthLabel` subtitle; month
context comes from the Overview hero or Plan month selector. Keep the single
`Edit Budgets` button.

**Summary strip:**

- Show three summary cells: `Planned`, `Spent` (renamed from `Actual`), and
  `Left` when net is >= 0 or `Over` when negative. Use magnitude formatting for
  the last cell (no `+`/`-` math sign under the label; example `Over` /
  `₱350.00`), and mask with `****` under `hideAmounts`.
- Compute:
  - `unbudgetedSpent = sum(row.spent where row.status === 'unbudgeted')`
  - `overCount = count(rows.status === 'over')`
  - `totalDifference = totalPlanned - totalSpent` (existing semantics)
- Tone: `Over` value danger; `Left` positive ink only when there are no over
  categories and no unbudgeted spending; when exceptions exist, render the Left
  value in neutral ink (never green) and show an exception line below the
  summary:
  - both: `₱650.00 unbudgeted · 1 category over budget`
  - only unbudgeted: `Includes ₱650.00 unbudgeted spending`
  - only over: `1 category over budget`
  - none: omit the line.
  Respect `hideAmounts` in the exception line (`**** unbudgeted...`), and keep
  accessible text.
- Mobile layout: compact stacked rows with label left / value right (not a tall
  3-row label-above-value box); at `sm+` use a three-column grid with labels
  above values. No truncation/ellipsis, values nowrap, 320px safe. Keep health
  pills on Overview exactly as existing testids/copy (`over`, `near limit`,
  `unbudgeted`, `on track`, calm empty hint) and preserve Overview alert-first
  ordering; `/plan` keeps default order and no health pills.

**Category rows:**

- Budgeted rows:
  - Top line: category name (wraps, never truncates) + status badge where
    applicable (`Over`, `At limit` when warn and percentUsed >= 100, `Near
    limit` otherwise), and right-aligned `.tabular-money` amount
    `₱3,400.00 of ₱3,000.00` (`₱spent of ₱planned`; use `of` rather than `/`).
  - Progress bar: keep `role="progressbar"` with `aria-label={`${category}
    budget usage`}`; visual fill width remains capped at 100%; expose real
    percent: `aria-valuemin=0`, `aria-valuemax={Math.max(100,
    Math.ceil(percentUsed))}`, `aria-valuenow={Math.round(percentUsed)}` (clamp
    for finite), and `aria-valuetext` such as `113% used, ₱400.00 over budget`
    or `72% used`; include `hideAmounts` masking in valuetext amount.
  - Bottom line: left `On track` / `At limit` / `Over` status + `· {pct}% used`;
    right outcome `₱500.00 left`, `₱400.00 over`, or `₱0.00 left` (no signed
    plus/minus math on left amounts; over magnitude labeled `over`). Color:
    over danger, warn warning, ok positive when left > 0, neutral otherwise.
  - Pacing line only for the current calendar month and budgeted rows with
    positive remaining: append `· ₱{perDay}/day left for {days} day(s)` where
    `days = daysInMonth - dayOfMonth + 1` (using local `getToday()` date), and
    `perDay = remaining / days`. Keep it compact and wrap-safe; mask amount
    under `hideAmounts` (`****/day`). Past/future months show no pacing note.
- Unbudgeted rows with spending:
  - Top line: category + `Unbudgeted` badge; right `₱650.00 spent`.
  - No progress bar, no `No target set` + `-₱650` duplication. Bottom line:
    `No budget set` plus a one-tap `Set budget` button (min 44px below `lg`),
    wired to open the shared editor focused on that category input. If
    `onSetBudget` is omitted, render just the neutral `No budget set` text. The
    row must not imply a zero target or produce a contradictory colored
    difference.
- Inactive rows: default collapsed on both routes; show/hide toggle text stays
  `Show N inactive category/categories` / `Hide N inactive ...`. Expanded
  inactive unbudgeted rows show the same neutral `No budget set` treatment (and
  `Set budget` when callback exists). Preserve no-opacity and focus-ring rules.
- Wide layout: add an opt-in wide presentation for `/plan` at `lg+` using two
  columns for category rows (`grid lg:grid-cols-2` with generous gap) while
  keeping DOM order and single-column Overview; if full two-column proves to
  fight 320/390/768/1280 overflow or test geometry, cap the `/plan` budget
  content width (`max-w-4xl` centered) instead and record the choice. Either
  way, reduce the excessive desktop eye travel without breaking the locked
  Overview grid.
- Keep `onEditBudgets`, `editButtonRef`, `showHealthSummary`, `prioritizeAlerts`
  contracts; add `onSetBudget?: (category: string) => void` and optional
  `wideLayout`/similar. Remove/retire `showAllByDefault` if no longer used, and
  update its tests.

### 4.3 Pure helpers and pacing

- Add to `src/lib/budgets.ts` (or a small helper module) pure functions:
  - month pacing from `monthStr` + `todayIso`: `isCurrentMonth`,
    `dayOfMonth`, `daysInMonth`, `daysRemaining`, and per-row daily allowance.
    Use existing local-date utility (`getToday()` / date parsing) without
    changing timezone semantics of month bucketing.
  - source resolution helper if needed (`Default`/`Override`/`Not set`) using
    existing target precedence (month override over global; categoryId-linked
    over legacy name; latest updatedAt) — reuse `buildBudgetProgress` precedence
    rather than duplicating a divergent rule.
  - previous-month copy map from raw targets + categories.
- Add focused unit tests for pacing (current/past/future month, last day, year
  boundary, leap month optional), source resolution, copy-last-month
  cross-year, zero/blank handling, and `hideAmounts`.
- Do not change `BudgetProgressRow` shape unless updating all equality tests;
  prefer derived helpers/UI calculations.
- Keep `buildBudgetProgress` status thresholds (`warn` at >=80 and <=100,
  `over` >100) and refund/fee semantics unchanged.

### 4.4 Route integration

- `MonthlySummaryCard.tsx`: replace inline budget editor markup with shared
  `BudgetEditor`; pass `onEditBudgets`, `onSetBudget`, raw targets, categories,
  previous-month values, and save handler preserving scope/generation fencing.
  Remove duplicate inline editor strings/tests; keep Overview slot placement and
  locked DOM order. Status/error feedback must be announced (`role="status"` /
  `role="alert"`).
- `src/app/plan/page.tsx`: extract/use the shared editor in BudgetsTab; replace
  watchlist while editing; focus heading on open and restore focus to Edit
  Budgets button; preserve `?tab=budgets` and scope fences. Add proper
  `aria-label`/focus behavior. Implement `Copy last month`, scope toggle,
  validation, status/error messaging, and save only changed rows. No schema or
  sync changes.
- Update `BudgetWatchlist` consumers for renamed `Monthly Budget`, summary
  semantics, row structure, unbudgeted `Set budget`, and optional wide layout.
- Existing `MonthlySummaryCard.test.tsx` budget tests and E2E label lookups must
  be updated to the new accessible names; do not weaken behavioral assertions
  (focus, no overflow, no raw palette, etc.).

---

## 5. Documentation, seed, and versioning

- New spec `DESIGN_DECISIONS.md` and `specs/budget-ux-improvements.md`.
- Update `DESIGN.md` with new budget decisions and register reference.
- Update `specs/budget-target-persistence.md` with superseding note for explicit
  scope behavior; update `overview-redesign.md` / `overview-trend-charts.md`
  references where budget component names/summary semantics changed.
- Update `specs/project-spec.md` current reality (version `0.35.0`, budget UX
  description in routes/summary, test counts if records exist), `specs/README.md`
  index, `specs/state.yaml` version/last action/metrics, `ARCHITECTURE_MAP.md`
  route/shared consumer/verification notes, `docs/design-audit.md` preflight +
  seed description if seed changed, `AGENTS.md` design rule.
- `scripts/seed-design-audit.mjs`: extend deterministic fixture with at least
  one global default row and one month override (and expected budget count in
  docs/verify messages) so Design Checker can see default/override badges,
  copy-last-month, and unbudgeted Set budget; keep all existing seeded states
  and reset behavior; run seed after blank-env build and record counts.
- Run `npm run version:bump minor` (target `0.35.0`) after source/spec edits; run
  `npm run check:version` and `npm run check:docs`.
- Keep pre-existing untracked `.agents/skills/supabase*` and `skills-lock.json`
  untouched; do not stage them.

---

## 6. Binary acceptance rubric (Builder must satisfy all)

| ID | Check | Pass condition |
| --- | --- | --- |
| R1 | Shared editor parity | Both `/` and `/plan?tab=budgets` render the same `Budget Editor` component; no duplicate inline editor code remains; editing replaces the watchlist on both routes. |
| R2 | Scope persistence | In `This month` scope, changing a value saves/updates a `month: "YYYY-MM"` target and preserves existing global targets; in `Monthly default`, saving writes `month: null`; a new month with no overrides inherits global defaults; source badges show Default/Override/Not set correctly. Covered by unit/E2E tests. |
| R3 | Copy last month | `Copy last month` fills drafts with previous month's effective targets across year boundary, does not write until Save, and saves only changed rows. Unit + E2E test. |
| R4 | Summary clarity | Summary labels are `Planned`/`Spent`/`Left` or `Over`; green Left is not shown when over/unbudgeted exceptions exist; exception line renders correct count/amount and masks under `hideAmounts`; 100% warn row shows `At limit`; progressbar `aria-valuetext`/values report real over-budget percent (e.g. 125% not 100%). Unit tests. |
| R5 | Row simplification & Set budget | Budgeted row shows category/badge, `spent of planned`, bar, status/percent, left/over outcome; unbudgeted row has no progressbar and has one-tap `Set budget` that opens editor focused on that category; no contradictory signed difference. Unit/E2E. |
| R6 | Focus & sticky actions | Opening editor focuses heading (or target input from Set budget); Cancel/Save restores focus to Edit Budgets; `/plan` does not drop focus to body; mobile footer/actions remain visible above BottomNav and inputs at 390×844 and 320×640 without overlap. Unit/E2E. |
| R7 | Inactive/title/layout | Heading/region is `Monthly Budget`, no duplicated month subtitle in watchlist, inactive rows collapsed by default on both routes with toggle preserved; Plan/Overview layout has no horizontal overflow at 320/390/768/1280, no mid-number wrap/truncation/ellipsis, and Plan wide layout choice (two-column or capped width) verified. E2E overflow assertions. |
| R8 | Pacing | Current-month budgeted rows with remaining > 0 show a `/day left for N day(s)` note; past/future months omit it; `hideAmounts` masks the amount; helper unit tests use fixed dates. Unit + component assertions. |
| R9 | Governance docs | `DESIGN_DECISIONS.md` exists with seeded accepted/superseded entries and new decisions; `AGENTS.md`, `DESIGN.md`, `docs/design-audit.md`, `.agents/workflow.md`, `ARCHITECTURE_MAP.md`, `specs/README.md` link/require it; `budget-target-persistence.md` has superseding note; all relative Markdown links resolve via `npm run check:docs`. |
| R10 | Existing regressions | All existing unit tests pass (update only assertions superseded by this plan), and Design Checker + targeted Playwright pass: focus/ARIA/contrast/hideAmounts/no raw palette/seed states. Specific commands in §7. |
| R11 | Version/docs | `npm run check:version` passes at `0.35.0`; `npm run check:docs` passes; no `DB_VERSION`/migration change (`021` stays latest, IDB v21); `specs/project-spec.md`, `specs/state.yaml`, `specs/README.md`, `DESIGN.md`, `ARCHITECTURE_MAP.md` updated. |

---

## 7. Verification commands (Builder and Lead)

From the worktree (`/home/user/.paseo/worktrees/33zbudps/expense-budget-ux`):

```bash
npm ci   # if node_modules is absent in the worktree
npm run lint
npx tsc --noEmit
npm test -- --runInBand
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build
CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run test:e2e -- --project=chromium --project=mobile --workers=1 --retries=0 --reporter=list
npm run check:version
npm run check:docs
```

Then for Design Checker visual evidence: serve the blank-env `out/` on a local
port (`PORT=4181 node e2e/serve-static.mjs` to avoid the existing 4180 server),
run `npm run audit:seed -- --url http://127.0.0.1:4181 --reset` after adapting
the seed URL flag as needed, and capture `/`, `/plan?tab=budgets`, editor open,
`This month`/`Monthly default` scopes, unbudgeted `Set budget`, and 320/390/768/
1280 + Light/Twilight checks per `docs/design-audit.md`. Design Checker must
report conflicts with `DESIGN_DECISIONS.md` first and finish with a
PASS/FAIL/BLOCKED verdict.

### Lead verification record (2026-12-30)

- Builder implemented R1–R11 in the worktree; Lead fixed scope-aware source badges
  (`Default` in Monthly default scope, `Override` only when a month target
  exists) and unique `Set budget for {category}` accessible names, then ran an
  independent read-only review.
- Review follow-ups fixed and covered by tests: pristine drafts resync when
  targets load late or sync updates while the editor is open (dirty edits are
  preserved); stale in-flight saves from a previous editor session/month no
  longer close or label a newly opened month editor; explicit zero-override
  semantics documented in DD-103 and tested; refund-only zero-target rows use
  neutral no-budget treatment without pacing; invalid drafts show a footer
  warning instead of skewed totals; historical Overview notes updated.
- Lead verified: `npm run lint` (0 errors/0 warnings), `npx tsc --noEmit` clean,
  `npm test -- --runInBand` **88 suites / 1166 tests passed**,
  blank-env `npm run build` (13 routes) success, targeted Playwright
  (`budget-target-persistence`, `overview-redesign`, `phase1-passbook-revamp`,
  `phase3-ledger-semantics`, `budget-ux`; chromium + mobile) **38 passed**,
  `npm run check:version` (0.35.0), `npm run check:docs` (118 local links, 3
  workspace-sibling skipped; migrations 001–021, DB v21), and audit seed reset
  via blank-env `PORT=4181` (9 accounts, 11 categories, 24 transactions,
  7 budget targets = 5 global defaults + 2 month overrides, 2 payout plans,
  3 installment bills, 6 templates, 2 occurrence resolutions; 0 blocked
  non-local requests).
- Design Checker visual re-audit: seeded Overview and Plan Budget screens at
  1280×900 and 390×844 (plus editor at 390×844/1280×900) show no horizontal
  overflow and no console errors; conflict log checked against
  `DESIGN_DECISIONS.md` (active decisions DD-001–DD-009, DD-101–DD-111).
- No schema, IDB version, migration, sync, writer, or bot contract change.


---

## 8. File map (planned)

| Area | Files |
| --- | --- |
| New shared editor | `src/components/summary/BudgetEditor.tsx` (+ tests), `src/components/summary/BudgetWatchlist.tsx` |
| Budget pure logic | `src/lib/budgets.ts`, `src/lib/budgets.test.ts` (helpers/tests) |
| Route integration | `src/components/summary/MonthlySummaryCard.tsx`, `src/app/plan/page.tsx` |
| Tests | `src/components/summary/MonthlySummaryCard.test.tsx`, new `BudgetEditor.test.tsx` / `BudgetWatchlist` tests, `src/lib/budgets.test.ts`, `e2e/budget-target-persistence.spec.ts`, `e2e/overview-redesign.spec.ts` (label updates), new/expanded budget UX E2E, `scripts/seed-design-audit.mjs` |
| Governance & docs | `DESIGN_DECISIONS.md`, `specs/budget-ux-improvements.md`, `specs/budget-target-persistence.md`, `specs/overview-redesign.md`/`overview-trend-charts.md` notes, `specs/project-spec.md`, `specs/README.md`, `specs/state.yaml`, `DESIGN.md`, `AGENTS.md`, `docs/design-audit.md`, `.agents/workflow.md`, `ARCHITECTURE_MAP.md`, `scripts/check-docs.mjs`, `.agents/skills/verify-expense-tracker/SKILL.md` |
| Version | files updated by `npm run version:bump minor` (`package.json`, `package-lock.json`, `src/lib/version.ts`) |

**Out of scope / deferred:** collapsing Accounts/Balance/Breakdown on Overview;
new schema/migration/sync/writer semantics; bot `/summary` behavior; automatic
monthly rollover without user Save; target deletion/archiving API; multi-user
sharing.

---

## 9. Review focus

Before coding, verify the plan against the locked rubric above. The Builder
must report: files changed, tests added/updated, command outputs (pass/fail),
scope/version docs touched, and any deviation from this plan. The Lead owns the
final verification, Design Checker re-review, and local commit; Builder does not
commit, push, or deploy. If an assumption breaks (e.g., sticky footer conflicts
with BottomNav or sync payload rejects global rows), return to plan rather than
weakening a rubric assertion.


---

## v0.37.0 Retention Budget Additions (DD-117, DD-119, DD-120)

- **Aggregate pacing line (DD-117):** `BudgetWatchlist` renders one secondary line under the summary strip — `≈ ₱X/day left for N day(s)` — only when the selected `monthStr` is the current calendar month, at least one row has `planned > 0`, `totalDifference > 0`, and there are no over-budget or unbudgeted-spending exceptions (same clean rule as green `Left`). Uses `getMonthPacing`/`getDailyAllowance` via pure `getAggregatePacingLine`; masked as `****` under `hideAmounts`. Omitted for past/future months, no budgets, exceptions, or non-positive remainder; labels, colors, and DD-004/DD-110/DD-111 slot placement are unchanged.
- **Previous-month spending bootstrap (DD-120):** Pure `getPreviousMonthSpendingByCategory(transactions, categories, monthStr)` uses the same refund / transfer-fee / categoryId resolution / reconciliation-exclusion semantics as `buildBudgetProgress` across year boundaries. `BudgetEditor` receives `previousMonthSpending` and shows draft-only `Use last month's spending` beside `Copy last month` in `This month` scope: fills month drafts with previous-month spent amounts (blank for zero), marks only differing rows dirty (DD-112), respects `hideAmounts` masking, disables while saving, and never writes until Save Budgets.
- **Actionable budgetless prompt:** When the Monthly Budget has categories but no targets/activity (`totalPlanned <= 0` and every row has `planned <= 0 && spent === 0`), an inline callout inside the budget card offers `Set up budgets` (opens the shared editor) and, when last month has targets or spending (`hasPreviousMonthBudgetHistory`), hints `Copy last month` / `Use last month's spending`. Existing health empty hint/testids remain.
- **Month continuity (DD-119):** Compact `This month` controls appear only when the displayed month is not the current calendar month on Overview hero, Plan Budgets selector, and Ledger desktop/mobile month controls, resetting through existing month/URL state. `useMonthRollover` advances the selected month on window focus/visibility only when the selected month equals the month that was current before the boundary and the current month changed (no polling; deliberate past/future browsing is never overridden). Mobile Ledger now renders an always-visible month row below the title (prev/next, month, All time, This month, shared-month sync) with 44px targets; desktop layout and All time/Shared Month sync remain.
- **Tests:** `budgets.test.ts`, `BudgetEditor.test.tsx`, `MonthlySummaryCard.test.tsx`, `useMonthRollover.test.tsx`, `TransactionList.test.tsx`, and `e2e/retention-ux-pass.spec.ts` R2–R4.
